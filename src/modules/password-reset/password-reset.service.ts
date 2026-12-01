import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { hashPassword } from "@/lib/auth/password";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { sendMail } from "@/modules/mailer/mailer.service";
import { sendSecurityNotice } from "@/modules/mailer/security-notice";
import { appUrl, renderPasswordReset } from "@/modules/mailer/templates";
import * as repo from "./password-reset.repository";
import { newPasswordSchema, resetEmailSchema, resetTokenSchema } from "./password-reset.schema";

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

const IP_LIMIT = 10;
const IP_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_LIMIT = 3;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;

/**
 * Chiede il recupero della password. Risponde sempre `{ ok: true }`, per qualunque email
 * (esistente, inesistente, disattivata, senza password, account macchina) e anche oltre i
 * limiti: ne' la risposta ne' il suo tempo devono dire se l'indirizzo e' registrato.
 * Per questo nel percorso della risposta ci sono solo i limiti e la ricerca (uguali per
 * tutti); la creazione del token e l'invio passano da `defer`, che il chiamante lega a
 * `after()` di Next. Un errore del lavoro differito va nel log, senza token ne' indirizzo.
 */
export async function requestPasswordReset(
  input: { email: unknown; ip: string },
  defer: (work: () => Promise<void>) => void,
): Promise<{ ok: true }> {
  const parsed = resetEmailSchema.safeParse(input.email);
  const email = parsed.success ? parsed.data : null;

  const ipOk = (await rateLimit(`pwreset:ip:${input.ip}`, IP_LIMIT, IP_WINDOW_MS)).ok;
  const emailOk = email ? (await rateLimit(`pwreset:email:${email}`, EMAIL_LIMIT, EMAIL_WINDOW_MS)).ok : false;
  // La ricerca si fa sempre, anche se un limite e' superato: stesso lavoro per tutti.
  const user = email ? await repo.findCandidateByEmail(email) : null;

  if (!ipOk || !emailOk || !user || !user.isActive || user.deletedAt || user.isServiceAccount) {
    return { ok: true };
  }

  defer(async () => {
    try {
      const token = generateToken();
      const url = appUrl(`/reimposta-password/${token}`);
      if (!url) {
        console.warn("[password-reset] APP_URL non impostata: nessuna email di recupero inviata");
        return;
      }
      const now = new Date();
      await repo.replaceTokens({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
        now,
      });
      const mail = renderPasswordReset({
        name: user.name,
        url,
        expiresInMinutes: PASSWORD_RESET_TTL_MS / 60_000,
      });
      await sendMail({ kind: "password_reset", to: user.email, ...mail });
    } catch (error) {
      console.error("[password-reset] richiesta non completata:", error instanceof Error ? error.name : "errore");
    }
  });
  return { ok: true };
}

/** Il link e' ancora buono? Per la pagina `/reimposta-password/<token>`; non consuma nulla. */
export async function peekPasswordReset(token: string): Promise<"valid" | "invalid"> {
  const parsed = resetTokenSchema.safeParse(token);
  if (!parsed.success) return "invalid";
  return (await repo.isTokenUsable(hashToken(parsed.data), new Date())) ? "valid" : "invalid";
}

/**
 * Imposta la nuova password con un token valido (una volta sola). Annota
 * `passwordChangedAt`: da quel momento le sessioni aperte prima smettono di valere
 * (`getCurrentUser`, collab). I token API e MCP non si toccano.
 */
export async function completePasswordReset(input: {
  token: unknown;
  password: unknown;
}): Promise<{ ok: true } | { ok: false; reason: "invalid" | "weak" }> {
  const password = newPasswordSchema.safeParse(input.password);
  if (!password.success) return { ok: false, reason: "weak" };
  const token = resetTokenSchema.safeParse(input.token);
  if (!token.success) return { ok: false, reason: "invalid" };

  const tokenHash = hashToken(token.data);
  const now = new Date();
  if (!(await repo.isTokenUsable(tokenHash, now))) return { ok: false, reason: "invalid" };

  const userId = await repo.consumeTokenAndSetPassword({
    tokenHash,
    passwordHash: await hashPassword(password.data),
    now,
  });
  if (!userId) return { ok: false, reason: "invalid" };

  // Audit nell'azienda dell'utente, se ne ha una; mai il token ne' l'hash.
  const organizationId = await repo.organizationOfUserForAudit(userId);
  if (organizationId) {
    await withOrganization(organizationId, () =>
      writeAuditLog({ userId, action: "user.password_reset", entityType: "User", entityId: userId, channel: "ui" }),
    );
  }
  // Avviso all'interessato: se non è stato lui, deve saperlo. Non lancia e non cambia l'esito.
  await sendSecurityNotice(userId, "password_changed");
  return { ok: true };
}
