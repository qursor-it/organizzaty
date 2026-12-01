"use server";

import { clientIpFromHeaders } from "@/lib/client-ip";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { setTicketCookie } from "@/lib/auth/mfa-ticket";
import { requiredSecondFactor } from "@/lib/auth/second-factor";
import { normalizeEmail } from "@/lib/email";
import { rateLimit } from "@/lib/rate-limit";
import { findLoginUserId, login } from "@/modules/users/user.service";

/** Dove si manda chi ha un secondo passo da fare dopo la password (il biglietto sta nel cookie). */
const SECOND_FACTOR_URLS = { verify: "/login/codice", enroll: "/login/configura-totp" } as const;

export interface LoginState {
  error?: string;
}

// Anti brute-force: max 10 tentativi di login per IP ogni 5 minuti.
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 5 * 60 * 1000;

// Anti brute-force per account: max 10 tentativi per email ogni 15 minuti.
// X-Forwarded-For è impostato dal client e quindi spoofabile (il valore più
// a sinistra non è affidabile): un attaccante può ruotarlo ad ogni richiesta
// per ottenere sempre un bucket IP nuovo. Il limite per email non dipende
// dall'header ed è la vera protezione contro il credential stuffing su un
// account noto; il limite per IP resta come difesa aggiuntiva.
const MAX_ATTEMPTS_PER_EMAIL = 10;
const WINDOW_MS_PER_EMAIL = 15 * 60 * 1000;

export async function loginAction(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const ipKey = `login:${await clientIpFromHeaders()}`;
  const rawEmail = formData.get("email");
  const email = typeof rawEmail === "string" ? normalizeEmail(rawEmail) : "";
  const emailKey = email ? `login:email:${email}` : null;

  const ipLimit = await rateLimit(ipKey, MAX_ATTEMPTS, WINDOW_MS);
  const emailLimit = emailKey
    ? await rateLimit(emailKey, MAX_ATTEMPTS_PER_EMAIL, WINDOW_MS_PER_EMAIL)
    : { ok: true, retryAfterMs: 0 };

  if (!ipLimit.ok || !emailLimit.ok) {
    return { error: "Troppi tentativi di accesso. Riprova più tardi." };
  }

  // Secondo passo: chi ha il TOTP, o e' un amministratore, non riceve la sessione dalla sola password.
  // Gli altri percorrono il codice di sempre, senza una verifica in piu'.
  const userId = email ? await findLoginUserId(email) : null;
  const mode = userId ? await requiredSecondFactor(userId) : null;
  if (userId && mode) {
    let verified = false;
    try {
      const user = await login({ email, password: formData.get("password") });
      verified = user.id === userId;
    } catch {
      // Credenziali errate: stesso messaggio di sempre.
    }
    if (!verified) return { error: "Email o password non validi." };
    await setTicketCookie({ userId, method: "password", mode });
    redirect(SECOND_FACTOR_URLS[mode]);
  }

  try {
    await signIn("credentials", {
      email,
      password: formData.get("password"),
      // /dashboard smista per device (telefono → vista mobile planner).
      redirectTo: "/dashboard",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: "Email o password non validi." };
    }
    // NextAuth lancia un NEXT_REDIRECT in caso di successo: va rilanciato
    throw error;
  }
  return {};
}
