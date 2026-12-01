import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { verifyPassword } from "@/lib/auth/password";
import { requiredSecondFactor } from "@/lib/auth/second-factor";
import { rateLimit } from "@/lib/rate-limit";
import { sendMail } from "@/modules/mailer/mailer.service";
import { appUrl, renderAccountErasure } from "@/modules/mailer/templates";
import * as repo from "./account-erasure.repository";
import { erasureEmailSchema, erasurePasswordSchema, erasureTokenSchema } from "./account-erasure.schema";

export const ACCOUNT_ERASURE_TTL_MS = 60 * 60 * 1000;

const IP_LIMIT = 10;
const EMAIL_LIMIT = 3;
const WINDOW_MS = 60 * 60 * 1000;
const CONFIRM_TOKEN_LIMIT = 5;
const CONFIRM_IP_LIMIT = 20;
const CONFIRM_WINDOW_MS = 15 * 60 * 1000;

export type ErasureRecipient = { name: string; email: string };

/**
 * Agganci delle email. Di base mandano i modelli di deletion.ts; i test li sostituiscono. Chi li collega
 * non deve loggare l'indirizzo ne' il link.
 */
export interface AccountErasureNotifier {
  /** Il link di cancellazione, per chi non ha aziende. */
  sendLink(to: ErasureRecipient, url: string, expiresInMinutes: number): Promise<void>;
  /** "Vai al profilo per lasciare l'azienda", per chi ha ancora un'azienda. */
  sendLeaveCompany(to: ErasureRecipient, url: string): Promise<void>;
  /** "Account cancellato", dopo la conferma. */
  sendErased(to: ErasureRecipient): Promise<void>;
}

const defaultNotifier: AccountErasureNotifier = {
  sendLink: async (to, url, expiresInMinutes) => {
    await sendMail({ kind: "deletion", to: to.email, ...renderAccountErasure({ name: to.name, kind: "link", url, expiresInMinutes }) });
  },
  sendLeaveCompany: async (to, url) => {
    await sendMail({ kind: "deletion", to: to.email, ...renderAccountErasure({ name: to.name, kind: "leave_company", url }) });
  },
  sendErased: async (to) => {
    await sendMail({ kind: "deletion", to: to.email, ...renderAccountErasure({ name: to.name, kind: "erased" }) });
  },
};
let notifier: AccountErasureNotifier = defaultNotifier;

/** Sostituisce le email (senza argomento, torna a quelle di base). */
export function setAccountErasureNotifier(next?: AccountErasureNotifier): void {
  notifier = next ?? defaultNotifier;
}

/**
 * Chiede il link di cancellazione dell'account. Risponde sempre `{ ok: true }`, per qualunque indirizzo
 * e anche oltre i limiti. Nel percorso della risposta ci sono solo i due limiti e una ricerca (uguali per
 * tutti); token, riga ed email passano da `defer`, che il chiamante lega a `after()` di Next.
 */
export async function requestAccountErasure(
  email: unknown,
  ip: string,
  defer: (work: () => Promise<void>) => void,
): Promise<{ ok: true }> {
  const parsed = erasureEmailSchema.safeParse(email);
  const address = parsed.success ? parsed.data : null;

  const ipOk = (await rateLimit(`accerase:ip:${ip}`, IP_LIMIT, WINDOW_MS)).ok;
  const emailOk = address ? (await rateLimit(`accerase:email:${address}`, EMAIL_LIMIT, WINDOW_MS)).ok : false;
  // La ricerca si fa sempre, anche se un limite e' superato: stesso lavoro per tutti.
  const user = address ? await repo.findCandidateByEmail(address) : null;

  if (!ipOk || !emailOk || !user) return { ok: true };
  if (user.deletedAt || user.erasedAt || user.isServiceAccount || user.isPlatformAdmin) return { ok: true };

  const recipient = { name: user.name, email: user.email };
  if (user.memberships > 0) {
    defer(async () => {
      try {
        const url = appUrl("/dashboard/profilo#lascia-azienda");
        if (!url) {
          console.warn("[account-erasure] APP_URL non impostata: nessuna email inviata");
          return;
        }
        await notifier.sendLeaveCompany(recipient, url);
      } catch (error) {
        console.error("[account-erasure] richiesta non completata:", error instanceof Error ? error.name : "errore");
      }
    });
    return { ok: true };
  }

  defer(async () => {
    try {
      const token = generateToken();
      const url = appUrl(`/cancella-account/${token}`);
      if (!url) {
        console.warn("[account-erasure] APP_URL non impostata: nessuna email inviata");
        return;
      }
      const now = new Date();
      await repo.replaceTokens({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + ACCOUNT_ERASURE_TTL_MS),
        now,
      });
      await notifier.sendLink(recipient, url, ACCOUNT_ERASURE_TTL_MS / 60_000);
    } catch (error) {
      console.error("[account-erasure] richiesta non completata:", error instanceof Error ? error.name : "errore");
    }
  });
  return { ok: true };
}

/** Il link e' ancora buono? Per la pagina; non consuma nulla (gli scanner aprono i link). */
export async function peekAccountErasure(token: unknown): Promise<"valid" | "expired" | "invalid"> {
  const parsed = erasureTokenSchema.safeParse(token);
  if (!parsed.success) return "invalid";
  const state = await repo.readToken(hashToken(parsed.data), new Date());
  if (state.state === "valid") return "valid";
  return state.state === "expired" ? "expired" : "invalid";
}

/**
 * Cancella l'account con un link valido (una volta sola). Se l'account ha una password serve quella giusta
 * e una password sbagliata non consuma il link; senza password basta il link.
 */
export async function confirmAccountErasure(input: {
  token: unknown;
  password?: unknown;
  code?: unknown;
  ip?: string;
}): Promise<{ ok: true } | { ok: false; reason: "invalid" | "expired" | "wrong_password" | "wrong_code" }> {
  const token = erasureTokenSchema.safeParse(input.token);
  if (!token.success) return { ok: false, reason: "invalid" };
  const tokenHash = hashToken(token.data);
  const now = new Date();

  // Tetto ai tentativi prima di qualunque verifica costosa: un link rubato non e' un oracolo della password.
  // Oltre il limite l'esito e' generico, come per un link inventato.
  const tokenOk = (await rateLimit(`accerase:confirm:token:${tokenHash}`, CONFIRM_TOKEN_LIMIT, CONFIRM_WINDOW_MS)).ok;
  const ipOk = input.ip ? (await rateLimit(`accerase:confirm:ip:${input.ip}`, CONFIRM_IP_LIMIT, CONFIRM_WINDOW_MS)).ok : true;
  if (!tokenOk || !ipOk) return { ok: false, reason: "invalid" };

  const state = await repo.readToken(tokenHash, now);
  if (state.state === "expired") return { ok: false, reason: "expired" };
  if (state.state !== "valid") return { ok: false, reason: "invalid" };

  if (state.passwordHash) {
    const password = erasurePasswordSchema.safeParse(input.password);
    if (!password.success || !(await verifyPassword(password.data, state.passwordHash))) {
      return { ok: false, reason: "wrong_password" };
    }
  }

  // Con il secondo passo attivo serve anche il codice (come per le altre strade); ha il suo limite.
  if ((await requiredSecondFactor(state.userId)) === "verify") {
    const code = typeof input.code === "string" ? input.code.trim() : "";
    if (code === "") return { ok: false, reason: "wrong_code" };
    const { verifySecondFactor } = await import("@/modules/totp/totp.service");
    const { kindOfCode } = await import("@/modules/totp/totp.schema");
    const second = await verifySecondFactor(state.userId, code, kindOfCode(code), { ip: input.ip });
    if (!second.ok) return { ok: false, reason: second.reason === "rate_limited" ? "invalid" : "wrong_code" };
  }

  if (!(await repo.consumeTokenAndErase({ tokenHash, userId: state.userId, now }))) return { ok: false, reason: "invalid" };

  try {
    await notifier.sendErased({ name: state.name, email: state.email });
  } catch (error) {
    console.error("[account-erasure] email di conferma non inviata:", error instanceof Error ? error.name : "errore");
  }
  return { ok: true };
}
