import { NextResponse, type NextRequest } from "next/server";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { handleApiError, jsonData } from "@/lib/api";
import { normalizeEmail } from "@/lib/email";
import { requiredSecondFactor } from "@/lib/auth/second-factor";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { findLoginUserId, login } from "@/modules/users/user.service";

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

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

function tooManyAttempts(retryAfterMs: number) {
  return NextResponse.json(
    {
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "Troppi tentativi di accesso. Riprova più tardi.",
        details: {},
      },
    },
    {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
    },
  );
}

function secondFactorRequired(code: "TOTP_REQUIRED" | "TOTP_ENROLLMENT_REQUIRED", message: string) {
  return NextResponse.json({ error: { code, message, details: {} } }, { status: 401 });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));

  const ipKey = `login:${clientIp(req)}`;
  const rawEmail = (body as { email?: unknown })?.email;
  const email = typeof rawEmail === "string" ? normalizeEmail(rawEmail) : "";
  const emailKey = email ? `login:email:${email}` : null;

  const ipLimit = await rateLimit(ipKey, MAX_ATTEMPTS, WINDOW_MS);
  const emailLimit = emailKey
    ? await rateLimit(emailKey, MAX_ATTEMPTS_PER_EMAIL, WINDOW_MS_PER_EMAIL)
    : { ok: true, retryAfterMs: 0 };

  if (!ipLimit.ok || !emailLimit.ok) {
    return tooManyAttempts(Math.max(ipLimit.retryAfterMs, emailLimit.retryAfterMs));
  }

  try {
    // Secondo passo: chi ha il TOTP non entra con la sola password. Senza `code` risponde 401 con il
    // codice che dice cosa manca (e solo dopo aver verificato la password, per non rivelare chi ha il TOTP).
    // Un amministratore senza TOTP lo attiva dal browser. Gli altri percorrono il codice di sempre.
    const userId = email ? await findLoginUserId(email) : null;
    const mode = userId ? await requiredSecondFactor(userId) : null;
    if (userId && mode) {
      const user = await login({ email, password: (body as { password?: unknown }).password }).catch(() => {
        throw new AuthError("CredentialsSignin");
      });
      if (user.id !== userId) throw new AuthError("CredentialsSignin");
      if (mode === "enroll") return secondFactorRequired("TOTP_ENROLLMENT_REQUIRED", "Attiva il secondo fattore dal browser.");
      const code = (body as { code?: unknown }).code;
      if (typeof code !== "string" || code === "") {
        return secondFactorRequired("TOTP_REQUIRED", "Serve il codice del secondo fattore.");
      }
      await signIn("totp", { email, password: (body as { password?: unknown }).password, code, redirect: false });
    } else {
      await signIn("credentials", { ...body, redirect: false });
    }
    await rateLimitReset(ipKey);
    if (emailKey) await rateLimitReset(emailKey);
    return jsonData({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Credenziali non valide.", details: {} } },
        { status: 401 },
      );
    }
    return handleApiError(error);
  }
}
