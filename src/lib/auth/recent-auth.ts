import { platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/access-control/core";
import { PermissionDeniedError, RateLimitedError, ValidationError } from "@/lib/errors";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { verifyPassword } from "./password";
import { requiredSecondFactor } from "./second-factor";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_KEY = (userId: string) => `confirm:password:${userId}`;
const CODE_KEY = (userId: string) => `confirm:code:${userId}`;

async function spendAttempt(key: string): Promise<void> {
  if (!(await rateLimit(key, MAX_ATTEMPTS, WINDOW_MS)).ok) throw new RateLimitedError();
}

/**
 * Conferma di un gesto distruttivo (cancellare l'azienda o l'account). Lancia se non basta:
 * - se l'account ha una password, la richiede (stessa verifica del login);
 * - se il secondo passo e' attivo, richiede il codice (stessa verifica del login con TOTP);
 * - se non ha password, rifiuta: deve prima sceglierne una da "Password dimenticata".
 */
export async function confirmSensitiveAction(
  actor: AuthUser,
  input: { password?: unknown; code?: unknown },
): Promise<void> {
  const row = await platformDb.user.findUnique({ where: { id: actor.id }, select: { passwordHash: true } });
  if (!row) throw new PermissionDeniedError("Account non trovato");

  if (!row.passwordHash) throw new PermissionDeniedError("Imposta prima una password da Password dimenticata");
  if (typeof input.password !== "string" || input.password === "") {
    throw new ValidationError("Scrivi la tua password per confermare");
  }
  // Come il login: senza un limite una sessione rubata sarebbe un oracolo della password.
  await spendAttempt(PASSWORD_KEY(actor.id));
  if (!(await verifyPassword(input.password, row.passwordHash))) throw new ValidationError("Password non corretta");

  if ((await requiredSecondFactor(actor.id)) === "verify") {
    if (typeof input.code !== "string" || input.code.trim() === "") {
      throw new ValidationError("Scrivi il codice a due passaggi per confermare");
    }
    await spendAttempt(CODE_KEY(actor.id));
    const { verifySecondFactor } = await import("@/modules/totp/totp.service");
    const result = await verifySecondFactor(actor.id, input.code, "totp");
    if (!result.ok) {
      if (result.reason === "rate_limited") throw new RateLimitedError();
      throw new ValidationError("Codice non valido");
    }
  }

  await rateLimitReset(PASSWORD_KEY(actor.id));
  await rateLimitReset(CODE_KEY(actor.id));
}
