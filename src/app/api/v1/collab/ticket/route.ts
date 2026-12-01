import { handleApiError, jsonData } from "@/lib/api";
import { PermissionDeniedError } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { signCollabTicket } from "@/lib/auth/session";
import { userColor } from "@/lib/collab/presence-types";

/**
 * Rilascia un ticket a breve scadenza (60s) per l'autenticazione della
 * connessione websocket verso il sidecar Hocuspocus (editing collaborativo
 * realtime, Fase 1). Il client lo passa come `token` a HocuspocusProvider,
 * il sidecar lo verifica con `verifyCollabTicket` (stesso secret di `@/lib/auth/session`)
 * e ne ricava l'utente autenticato — vedi services/collab/auth.ts.
 *
 * Vita breve di proposito: il ticket autentica solo l'handshake iniziale della
 * connessione, non l'intera sessione collaborativa (che resta valida finché il
 * websocket è aperto), quindi non serve una TTL lunga come il cookie di sessione.
 *
 * Il ticket porta anche l'azienda in cui l'utente sta lavorando (`CollabTicketPayload`):
 * il sidecar la confronta con quella del documento.
 */
export async function GET() {
  try {
    const actor = await requireUser();
    // Il ticket permette di scrivere nei documenti: la sessione di supporto e' in sola lettura.
    if (actor.via === "support") throw new PermissionDeniedError("Sei in modalità supporto: sola lettura");
    const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
    if (!secret) {
      throw new Error("AUTH_SECRET (o NEXTAUTH_SECRET) non configurato");
    }

    const ticket = signCollabTicket(
      { userId: actor.id, organizationId: actor.organizationId, iat: Date.now(), exp: Date.now() + 60_000 },
      secret,
    );

    return jsonData({
      ticket,
      user: {
        id: actor.id,
        name: actor.name || actor.email,
        color: userColor(actor.id),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
