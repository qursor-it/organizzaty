import { clearSupportCookie, readSupportCookiePayload, resolveSupportSession } from "@/modules/support/support.session";
import { recordSessionEnd } from "@/modules/support/support.session.service";

/**
 * Uscita dalla sessione di supporto: cancella il cookie e scrive `support.session_ended` nei due
 * registri (una volta sola per sessione). E' l'unica richiesta non-GET che il middleware lascia
 * passare con il cookie (`SUPPORT_EXIT_PATH`). Risponde con un rinvio alla scheda dell'azienda.
 */
export const dynamic = "force-dynamic";

function redirectTo(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path } });
}

export async function POST() {
  const payload = await readSupportCookiePayload();
  if (payload) await recordSessionEnd(payload, "uscita dal banner");
  await clearSupportCookie();
  return redirectTo(payload ? `/piattaforma/aziende/${encodeURIComponent(payload.organizationId)}` : "/piattaforma");
}

/**
 * Pulizia di un cookie che non regge piu' (consenso scaduto o revocato): le pagine non possono
 * cancellarlo, questa rotta si. Con una sessione ancora valida non fa niente.
 */
export async function GET(req: Request) {
  if (!(await resolveSupportSession())) await clearSupportCookie();
  // `next` solo se e' un percorso interno (niente "//" ne' schemi).
  const next = new URL(req.url).searchParams.get("next");
  return redirectTo(next && /^\/(?!\/)[\w\-./?=&%]*$/.test(next) ? next : "/dashboard");
}
