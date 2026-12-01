import { clientIpFromHeaders } from "@/lib/client-ip";
import { rateLimit } from "@/lib/rate-limit";
import { login, loadLoginUser } from "@/modules/users/user.service";
import { kindOfCode } from "@/modules/totp/totp.schema";
import { readTicket, takeTicketCookie } from "./mfa-ticket";
import { requiredSecondFactor } from "./second-factor";

/**
 * `authorize()` dei provider NextAuth, in un file a parte perche' si possano provare senza
 * avviare NextAuth (src/auth.ts lo avvia all'import).
 *
 * `credentials` (solo password) respinge chiunque abbia un secondo passo da fare: la sessione con
 * la sola password non esiste piu' per lui, da nessuna porta (modulo, API v1, POST diretta a
 * /api/auth/callback/credentials). La sessione di chi ha il secondo passo nasce solo dal provider
 * `totp`, dopo il codice.
 */

export interface AuthorizedUser {
  id: string;
  name: string;
  email: string;
  role: import("@/generated/prisma/client").Role;
  organizationId: string;
}

function toAuthorized(user: {
  id: string;
  name: string;
  email: string;
  role: AuthorizedUser["role"];
  organizationId: string;
}): AuthorizedUser {
  return { id: user.id, name: user.name, email: user.email, role: user.role, organizationId: user.organizationId };
}

export { clientIpFromHeaders };

export async function authorizeCredentials(
  credentials: Partial<Record<string, unknown>> | undefined,
): Promise<AuthorizedUser | null> {
  try {
    const user = await login({
      email: String(credentials?.["email"] ?? ""),
      password: String(credentials?.["password"] ?? ""),
    });
    // Chi ha un secondo passo da fare non entra con la sola password.
    if (await requiredSecondFactor(user.id)) return null;
    return toAuthorized(user);
  } catch {
    // login() lancia ValidationError o UnauthorizedError → credenziali errate
    return null;
  }
}

/**
 * Provider `totp`: due forme. Con `ticket` (pagine /login/codice e /login/configura-totp) il
 * biglietto viene dal cookie e dal modulo, e si consuma una volta sola; con `email`, `password` e
 * `code` (API v1) la password si verifica qui. In entrambi i casi l'utente si ricostruisce dal database.
 * Nessun esito dice se il problema era il biglietto, il codice o l'utente: sempre null.
 */
export async function authorizeTotp(
  credentials: Partial<Record<string, unknown>> | undefined,
): Promise<AuthorizedUser | null> {
  try {
    const code = String(credentials?.["code"] ?? "");
    const { verifySecondFactor, hasConfirmedTotp } = await import("@/modules/totp/totp.service");
    const ip = await clientIpFromHeaders();

    const ticketField = credentials?.["ticket"];
    if (typeof ticketField === "string" && ticketField !== "") {
      // Il biglietto del modulo vale solo se e' lo stesso che il browser ha nel cookie, che si
      // cancella qui: chi lo riusa (o lo ha copiato) trova il cookie vuoto.
      const cookieValue = await takeTicketCookie();
      if (!cookieValue || cookieValue !== ticketField) return null;
      const ticket = readTicket(ticketField);
      if (!ticket) return null;
      // Una volta sola, anche se il valore firmato fosse stato copiato altrove.
      const once = await rateLimit(`mfa-ticket:${ticket.jti}`, 1, Math.max(ticket.exp - Date.now(), 1000));
      if (!once.ok) return null;

      if (ticket.mode === "verify") {
        const result = await verifySecondFactor(ticket.userId, code, kindOfCode(code), { ip });
        if (!result.ok) return null;
      } else if (ticket.mode === "enrolled") {
        // Lo emette solo confirmEnrollmentAction, dopo il primo codice giusto di chi lo tiene;
        // si controlla comunque che l'attivazione sia davvero confermata.
        if (!(await hasConfirmedTotp(ticket.userId))) return null;
      } else {
        // enroll: l'attivazione non e' ancora confermata da chi lo tiene, quindi non apre mai.
        return null;
      }
      const user = await loadLoginUser(ticket.userId);
      return user ? toAuthorized(user) : null;
    }

    // Forma dell'API: password e codice insieme.
    const user = await login({
      email: String(credentials?.["email"] ?? ""),
      password: String(credentials?.["password"] ?? ""),
    });
    if ((await requiredSecondFactor(user.id)) !== "verify") return null;
    const result = await verifySecondFactor(user.id, code, kindOfCode(code), { ip });
    return result.ok ? toAuthorized(user) : null;
  } catch {
    return null;
  }
}
