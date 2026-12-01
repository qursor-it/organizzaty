import { createHash } from "node:crypto";
import { Database } from "@hocuspocus/extension-database";
import { Server } from "@hocuspocus/server";
import {
  afterUnloadDocument,
  connected,
  fetchDocument,
  onAuthenticate,
  onAwarenessUpdate,
  onDisconnect,
  onRequest,
  storeDocument,
} from "./hooks";
import { logDatabaseRole } from "./prisma";

/**
 * Entrypoint del sidecar Hocuspocus (editing collaborativo realtime, Fase 1;
 * presenza, Fase 3).
 *
 * Processo Node standalone separato dall'app Next.js (vedi CLAUDE.md del task:
 * il bundle "standalone" di Next non contiene `services/`, `tsx` né i sorgenti
 * necessari). Avviato con `tsx services/collab/index.ts` sia in sviluppo sia
 * nell'immagine Docker dedicata (stage `collab` nel Dockerfile di root).
 *
 * Autenticazione e persistenza sono delegate a hooks.ts (framework-free lato
 * dominio, riusa registry/authorize/render di Fase 0). Qui solo il wiring
 * della configurazione Hocuspocus.
 */

const port = Number(process.env.COLLAB_PORT ?? 4366);

/**
 * Secret compromesso: valore di default noto pubblicamente, in passato
 * committato nel repo. Se AUTH_SECRET/NEXTAUTH_SECRET valgono ancora questo
 * (o sono assenti) il sidecar non deve avviarsi — vedi assertAuthSecret più
 * sotto (fix hardening, Fase 5). Stesso fallback env letto da
 * services/collab/auth.ts e dall'onRequest di /presence (hooks.ts).
 */
const LEAKED_DEFAULT_AUTH_SECRET_HASH =
  "ec9ac4f3636071336ca05e7a9e035775ae2fe1b346a3f4d742f8c2b39a0dc30e";

function assertAuthSecret(): void {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) {
    console.error(
      "[collab] avvio del sidecar rifiutato: AUTH_SECRET/NEXTAUTH_SECRET non impostato.",
    );
    process.exit(1);
  }
  if (createHash("sha256").update(secret).digest("hex") === LEAKED_DEFAULT_AUTH_SECRET_HASH) {
    console.error(
      "[collab] avvio del sidecar rifiutato: AUTH_SECRET/NEXTAUTH_SECRET usa il valore di default compromesso (committato in passato). Impostare un secret nuovo e privato.",
    );
    process.exit(1);
  }
}

assertAuthSecret();

/**
 * Rete di sicurezza: Hocuspocus invoca alcuni hook senza attenderli (store
 * debounced, awareness) e ne rilancia gli errori. Un rifiuto sfuggito non deve
 * spegnere il sidecar per TUTTI i documenti aperti: si logga e si resta su.
 * Gli hook noti gestiscono già i propri errori (vedi storeDocument).
 */
process.on("unhandledRejection", (reason) => {
  console.error("[collab] unhandledRejection (processo mantenuto attivo):", reason);
});

/**
 * Limite alla dimensione massima di un singolo frame WebSocket (fix DoS,
 * Fase 5 hardening): senza un tetto un client potrebbe inviare un frame
 * arbitrariamente grande e gravare su memoria/CPU del sidecar prima ancora
 * che il payload arrivi a un livello applicativo in grado di validarlo.
 * Passato come `websocketOptions` (secondo argomento del costruttore
 * `Server`, distinto dalla `configuration` di Hocuspocus): finisce diretto
 * nelle `ws.ServerOptions` di `new WebSocketServer({ noServer: true,
 * ...websocketOptions })` — vedi Server.d.ts/hocuspocus-server.cjs in
 * @hocuspocus/server. 1 MB è ampiamente sopra la dimensione di un update Yjs
 * legittimo per i campi collaborativi di questo progetto (note/task/ecc.,
 * testo formattato, non allegati binari).
 */
const MAX_PAYLOAD_BYTES = 1_048_576; // 1 MB

const server = new Server(
  {
    port,
    quiet: true,

    // Debounce del write-back (onStoreDocument/Database.store): non persistere
    // a ogni singola keystroke, ma al massimo ogni 2s di inattività, con un tetto
    // massimo di 10s anche sotto scrittura continua (maxDebounce) — vive a
    // livello di server, non della Database extension (vedi hooks.ts).
    debounce: 2000,
    maxDebounce: 10_000,

    onAuthenticate,
    afterUnloadDocument,

    // Presenza (Fase 3, vedi hooks.ts e presence.ts): tracciano chi ha una
    // stanza aperta e se la sta modificando o solo visualizzando, ed espongono
    // lo snapshot su GET /presence (stessa porta, vedi onRequest).
    connected,
    onDisconnect,
    onAwarenessUpdate,
    onRequest,

    extensions: [
      new Database({
        fetch: fetchDocument,
        store: storeDocument,
      }),
    ],
  },
  { maxPayload: MAX_PAYLOAD_BYTES },
);

server
  .listen()
  .then(() => {
    console.log(`[collab] sidecar Hocuspocus in ascolto sulla porta ${port}`);
    void logDatabaseRole();
  })
  .catch((error: unknown) => {
    console.error("[collab] avvio del sidecar fallito:", error);
    process.exit(1);
  });
