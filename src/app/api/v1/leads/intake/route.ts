import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonError, jsonTooManyRequests } from "@/lib/api";
import { hashToken, parseBearer, resolveLeadFormTokenUser } from "@/lib/auth/api-token";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { OrganizationLockedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { createLeadFromForm } from "@/modules/leads/lead.service";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";

const WINDOW_MS = 60 * 60 * 1000;
/** Tentativi con token sbagliato per IP all'ora: frena chi prova a indovinare la chiave. */
const AUTH_FAILURES_PER_IP = 20;
/** Lead creati per token all'ora: tetto all'inondazione se la chiave trapela o il sito non filtra i bot. */
const LEADS_PER_TOKEN = 100;

/**
 * Ingresso generico dei form contatti dei siti: crea un lead.
 *
 * Auth: `Authorization: Bearer hub_form_…`, un token `lead_form` emesso dalle
 * Impostazioni, intestato al service account e valido SOLO qui (docs/lead-intake.md).
 *
 * Solo server-to-server: una richiesta con `Origin` arriva da un browser, cioè
 * la chiave sta nel JavaScript della pagina ed è già pubblica. Si rifiuta
 * subito, prima di guardare il token, così l'errore di integrazione emerge al
 * primo test invece di restare una chiave esposta che "funziona".
 */
export async function POST(req: NextRequest) {
  try {
    if (req.headers.get("origin")) {
      return jsonError("FORBIDDEN", "Chiamata dal browser non consentita: invoca l'endpoint dal server del sito", 403);
    }

    // Contato prima di guardare il token (azzerato al successo): oltre il tetto nemmeno la chiave giusta passa.
    const failureKey = `lead-intake-auth:${await clientIpFromHeaders()}`;
    const failures = await rateLimit(failureKey, AUTH_FAILURES_PER_IP, WINDOW_MS);
    if (!failures.ok) return jsonTooManyRequests("Troppi tentativi falliti.", failures.retryAfterMs);

    const token = parseBearer(req.headers.get("authorization"));
    const actor = await resolveLeadFormTokenUser(token);
    if (!actor || !token) return jsonError("UNAUTHORIZED", "Autenticazione richiesta", 401);
    await rateLimitReset(failureKey);

    return await withOrganization(actor.organizationId, async () => {
      const e = await getEntitlements(actor.organizationId);
      if (!e.writable) throw new OrganizationLockedError(e.state as "locked" | "suspended" | "deleting", e.lockedSince);

      const limit = await rateLimit(`lead-intake:${hashToken(token)}`, LEADS_PER_TOKEN, WINDOW_MS);
      if (!limit.ok) return jsonTooManyRequests("Troppi lead in poco tempo.", limit.retryAfterMs);

      const body = await req.json().catch(() => ({}));
      return jsonData(await createLeadFromForm(actor, body), 201);
    });
  } catch (error) {
    return handleApiError(error);
  }
}
