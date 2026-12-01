import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { jsonData } from "@/lib/api";
import { expectedCronSecret } from "@/modules/subscriptions/cron-secret";
import { runCronTick } from "@/modules/subscriptions/subscription.cron";

/**
 * Giro periodico interno (fase B3): lo chiama il servizio `cron` dei compose ogni 15 minuti
 * sulla rete interna. Non e' un'API pubblica e non ha un utente: si autentica con
 * `x-cron-secret`: il valore di `CRON_SECRET` se c'e', altrimenti `sha256("cron:" + AUTH_SECRET)`
 * (mai `AUTH_SECRET` in chiaro). Senza nessuno dei due risponde 503 e non fa niente.
 * Esiste in ogni edizione: i passi dell'hosting (prova, blocco, cancellazione) si saltano da soli senza `planLimits`.
 */
export const dynamic = "force-dynamic";

/** Confronto a tempo costante: l'hash porta entrambi a 32 byte, `timingSafeEqual` lancia con lunghezze diverse. */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function error(status: number, code: string, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export async function POST(req: NextRequest) {
  const secret = expectedCronSecret();
  if (!secret) return error(503, "CRON_NOT_CONFIGURED", "Segreto del cron non configurato");
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!given || !sameSecret(given, secret)) return error(401, "UNAUTHORIZED", "Non autorizzato");
  return jsonData(await runCronTick());
}

const notAllowed = () => error(405, "METHOD_NOT_ALLOWED", "Metodo non consentito", { Allow: "POST" });
export const GET = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
