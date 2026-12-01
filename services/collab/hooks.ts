import { createHash, timingSafeEqual } from "node:crypto";
import type {
  afterUnloadDocumentPayload,
  connectedPayload,
  fetchPayload,
  onAuthenticatePayload,
  onAwarenessUpdatePayload,
  onDisconnectPayload,
  onRequestPayload,
  storePayload,
} from "@hocuspocus/server";
import sanitizeHtml from "sanitize-html";
import { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/access-control/core";
import { canEditCollabField, canViewCollabField } from "@/lib/collab/authorize";
import { userColor } from "@/lib/collab/presence-types";
import { NOTE_DOC_ENTITY, modelNameOf, parseDocName, type CollabKind } from "@/lib/collab/registry";
import { canvasSceneJson, elementsFromDoc, parseScene } from "@/lib/collab/canvas";
import { sheetFromDoc, sheetSnapshotJson } from "@/lib/collab/sheet";
import { parseSheetContent } from "@/lib/sheet/sheet-model";
import { collabAuditPayload } from "@/lib/collab/audit-payload";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "@/lib/collab/sanitize-config";
import { ydocToHtml } from "@/lib/collab/render";
import { userTopic } from "@/lib/collab/publish";
import { diffMentionIds } from "@/lib/mentions";
import { isCommunicationHiddenFrom, type VisibilityDb } from "@/modules/communications/communication.visibility";
import { withOrganization } from "@/lib/organization-context";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import {
  buildMentionNotifications,
  createNotificationsDeduped,
  type NotificationDelegate,
} from "@/lib/notifications-core";
import type { IncomingMessage } from "node:http";
import { resolveAuthUserFromTicket } from "./auth";
import { addPresence, clearPresence, getRecentEditors, getSnapshot, removePresence, setPresenceState } from "./presence";
import { bumpRevision, getRevision, getRevisions, waitForChange } from "./revisions";
import { prisma, transaction } from "./prisma";

/**
 * Logica del sidecar Hocuspocus (autenticazione + persistenza dei documenti
 * collaborativi). Framework-free lato dominio: riusa gli stessi moduli
 * condivisi dell'app (registry/authorize/render, vedi Fase 0) — qui viviamo
 * solo l'orchestrazione specifica di Hocuspocus (payload dei hook, Prisma,
 * sanitizzazione HTML).
 */

/**
 * Accessor generico ai modelli Prisma il cui nome è noto solo a runtime
 * (`CollabField.table`, es. "note", "fixedCost"). Il registro Fase 0 non
 * esprime un tipo letterale per `table` (framework-free, niente dipendenza dai
 * tipi generati Prisma), quindi qui l'accesso resta necessariamente non
 * tipizzato — contenuto in un unico punto invece di sparso nei hook.
 */
type AnyDelegate = {
  findUnique: (args: { where: { id: string }; select: Record<string, true> }) => Promise<Record<string, unknown> | null>;
};

function delegate(client: object, table: string): AnyDelegate {
  return (client as unknown as Record<string, AnyDelegate>)[table];
}

/**
 * Allowlist HTML conservativa per l'output di TipTap StarterKit (vedi
 * collabExtensions in src/lib/collab/extensions.ts): niente script/style/
 * attributi "on*", solo i tag effettivamente producibili dallo schema.
 *
 * Costruita dalle costanti condivise in `sanitize-config.ts` (Fase 5
 * hardening) invece di un allowlist inline: stessa fonte di verità usata dal
 * sanitizzatore lato render (`RichContent`), comportamento invariato.
 */
const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTR,
  allowedSchemes: ALLOWED_SCHEMES,
};

/**
 * DocName per cui è già stata scritta la entry di audit "inizio sessione di
 * modifica" dal caricamento del processo. Coalescing intenzionale: una
 * sessione collaborativa può generare centinaia di `store` (ogni debounce),
 * ma un solo AuditLog per sessione è sufficiente a tracciare "chi ha toccato
 * cosa" — vedi nota su `store` più sotto. Ripulito in `afterUnloadDocument`
 * così una sessione successiva (dopo che tutti si sono disconnessi) logga di nuovo.
 */
const auditedDocNames = new Set<string>();

/**
 * Cap conservativo sulla dimensione di un documento collaborativo persistito
 * (fix DoS, Fase 5 hardening): sia lo stato Yjs autoritativo (CollabDoc.state)
 * sia l'HTML derivato (colonna sorgente) restano ben sotto qualche decina di
 * KB per i campi collaborativi di questo progetto (testo formattato di
 * note/task/preventivi ecc., non allegati binari) — un documento che supera
 * questa soglia è quasi certamente un client rotto/malevolo che continua a
 * incollare o duplicare contenuto, non un uso legittimo. 1 MB lascia comunque
 * ampio margine sopra qualunque contenuto testuale plausibile.
 */
const MAX_STORE_BYTES = 1_048_576; // 1 MB

/**
 * Il foglio (BOARD-46) è l'eccezione: il suo contenuto è già limitato dalla
 * griglia (500×26 celle), e un foglio pieno con formule e formattazione su
 * ogni cella supera 1 MB (misurato: ~1,3 MB di stato Yjs). Con il cap comune
 * il salvataggio verrebbe scartato in silenzio. 4 MB lasciano spazio alla
 * crescita dello stato Yjs con la storia delle modifiche.
 */
const MAX_SHEET_STORE_BYTES = 4 * 1_048_576;

function maxStoreBytes(kind: CollabKind): number {
  return kind === "sheet" ? MAX_SHEET_STORE_BYTES : MAX_STORE_BYTES;
}

/**
 * Finestra di attribuzione delle mention collaborative: deve coprire il
 * maxDebounce dello store (10s, vedi index.ts) con margine, perché il diff
 * delle mention gira al write-back debounced — ben dopo che l'awareness
 * "editing" del client è scaduta (1.5s di inattività).
 */
const MENTION_ATTRIBUTION_WINDOW_MS = 15_000;

/**
 * Azienda della connessione: la restituisce `onAuthenticate` e Hocuspocus la
 * fonde nel `context` di ogni hook successivo. Senza, non si tocca il database:
 * un hook che parte senza sapere di chi è il documento non deve indovinarlo.
 */
function organizationIdOf(context: unknown): string {
  const organizationId = (context as { organizationId?: unknown } | undefined)?.organizationId;
  if (typeof organizationId !== "string" || organizationId === "") {
    throw new Error("Connessione collaborativa senza azienda");
  }
  return organizationId;
}

/** Identità minima usata per la presenza (Fase 3) — vedi presence-types.ts. */
interface PresenceIdentity {
  id: string;
  name: string;
  color: string;
}

/**
 * onAuthenticate: autorizza l'upgrade websocket per una stanza (docName).
 *
 * Rifiuta (lancia) se: ticket invalido/scaduto, docName sconosciuto al
 * registro, entità genitore non trovata o soft-eliminata, oppure permesso di
 * lettura assente sul modulo. Se l'utente può leggere ma non modificare,
 * la connessione viene declassata a sola lettura invece di essere rifiutata
 * (`connectionConfig.readOnly`, applicato da Hocuspocus quando costruisce la
 * `Connection` — vedi ConnectionConfiguration in @hocuspocus/server/types).
 *
 * Il ritorno include anche `presenceUser` (nome + colore, non presenti su
 * `AuthUser`): finisce fuso nel context della connessione (vedi Hocuspocus.js:
 * `hookPayload.context = { ...context, ...ritorno }`), da cui lo legge
 * l'hook `connected` per alimentare lo store di presenza (Fase 3, vedi
 * presence.ts). Stesso nome/colore mostrati dalla ticket route e da
 * CollaborationCaret (vedi collab-editor.tsx), per coerenza visiva.
 */
export async function onAuthenticate(
  data: onAuthenticatePayload,
): Promise<{ user: AuthUser; canEdit: boolean; presenceUser: PresenceIdentity; organizationId: string }> {
  const { documentName, token, connectionConfig } = data;

  const user = await resolveAuthUserFromTicket(token);
  if (!user) throw new Error("Ticket non valido o scaduto");

  const parsed = parseDocName(documentName);
  if (!parsed) throw new Error(`Documento collaborativo sconosciuto: ${documentName}`);
  const { field, id } = parsed;

  // Azienda bloccata (prova finita, sospesa, in cancellazione): la connessione non si apre, cosi' non
  // si arriva mai a un salvataggio rifiutato. Stesso messaggio del documento assente (nessun oracolo).
  if (!(await getEntitlements(user.organizationId)).writable) {
    throw new Error(`Entità non trovata per il documento collaborativo: ${documentName}`);
  }

  const select: Record<string, true> = { deletedAt: true, organizationId: true };
  if (field.table === "note") select.type = true;
  if (field.ownerColumn) select[field.ownerColumn] = true;
  if (field.assignedColumn) select[field.assignedColumn] = true;
  if (field.isPublicColumn) select[field.isPublicColumn] = true;
  if (field.allowedViewersColumn) select[field.allowedViewersColumn] = true;

  // La lettura gira nell'azienda del ticket: il documento di un'altra azienda è
  // una riga assente. Il confronto esplicito sotto è la seconda difesa, e il
  // messaggio è lo stesso del documento che non esiste (nessun oracolo).
  const parent = await withOrganization(user.organizationId, () =>
    delegate(prisma, field.table).findUnique({ where: { id }, select }),
  );
  if (!parent || parent.deletedAt || parent.organizationId !== user.organizationId) {
    throw new Error(`Entità non trovata per il documento collaborativo: ${documentName}`);
  }

  // Un'email non abbinata della casella di un collega non si apre, nemmeno
  // all'owner: stesso messaggio del documento assente (nessun oracolo).
  if (
    field.table === "communication" &&
    (await withOrganization(user.organizationId, () =>
      isCommunicationHiddenFrom(prisma as unknown as VisibilityDb, user, id),
    ))
  ) {
    throw new Error(`Entità non trovata per il documento collaborativo: ${documentName}`);
  }

  if (field.table === "note" && NOTE_DOC_ENTITY[parent.type as string] !== field.entity) {
    throw new Error(`Tipo nota/docName mismatch per ${documentName}`);
  }

  // Proprietario/assegnatario e (per le note) visibilità normalizzati: servono sia
  // alla view check (privacy per-item: task privato, nota privata) sia alla edit
  // check più sotto.
  const ownerId = field.ownerColumn ? ((parent[field.ownerColumn] as string | null) ?? null) : null;
  const assignedToId = field.assignedColumn
    ? ((parent[field.assignedColumn] as string | null) ?? null)
    : null;
  const isPublic = field.isPublicColumn
    ? ((parent[field.isPublicColumn] as boolean | null) ?? null)
    : null;
  const allowedViewerIds = field.allowedViewersColumn
    ? ((parent[field.allowedViewersColumn] as string[] | null) ?? null)
    : null;
  const collabParent = { ownerId, assignedToId, isPublic, allowedViewerIds };

  if (!canViewCollabField(user, field, collabParent)) {
    throw new Error("Permesso di lettura negato sul documento collaborativo");
  }

  const canEdit = canEditCollabField(user, field, collabParent);
  if (!canEdit) {
    connectionConfig.readOnly = true;
  }

  const presenceUser: PresenceIdentity = { id: user.id, name: user.name, color: userColor(user.id) };

  // Il valore di ritorno viene fuso nel context dell'hook successivo/della
  // connessione (vedi Hocuspocus.js: `hookPayload.context = { ...context, ...ritorno }`).
  return { user, canEdit, presenceUser, organizationId: user.organizationId };
}

/**
 * connected: la connessione è pienamente stabilita (dopo onAuthenticate).
 *
 * Usiamo questo hook (e non `onConnect`, che spara PRIMA di onAuthenticate,
 * quando `context` non porta ancora `presenceUser` — verificato leggendo
 * l'ordine reale in node_modules/@hocuspocus/server/dist/hocuspocus-server.cjs:
 * `onConnect` → `onAuthenticate` → `setUpNewConnection` → `connected`, con
 * `hookPayload.context` accumulato via merge ad ogni passaggio) per registrare
 * la connessione nello store di presenza (Fase 3, vedi presence.ts). Stato
 * iniziale sempre "viewing": passa a "editing" solo quando l'awareness del
 * client lo segnala (vedi onAwarenessUpdate più sotto).
 *
 * `data.socketId` è l'id di connessione stabile assegnato da Hocuspocus
 * (crypto.randomUUID() alla ricezione della websocket, invariato per tutta la
 * sua vita — stesso valore su onAuthenticate/connected/onDisconnect): lo
 * riusiamo come chiave di presenza invece di inventarne uno nostro.
 */
export async function connected(data: connectedPayload): Promise<void> {
  const { documentName, socketId, context } = data;
  const presenceUser = (context as { presenceUser?: PresenceIdentity } | undefined)?.presenceUser;
  if (!presenceUser) return; // difensivo: non dovrebbe accadere, onAuthenticate lo valorizza sempre.

  addPresence(
    documentName,
    socketId,
    {
      userId: presenceUser.id,
      name: presenceUser.name,
      color: presenceUser.color,
      state: "viewing",
      connectedAt: Date.now(),
    },
    organizationIdOf(context),
  );
}

/** onDisconnect: rimuove la connessione dallo store di presenza. */
export async function onDisconnect(data: onDisconnectPayload): Promise<void> {
  removePresence(data.documentName, data.socketId);
}

/**
 * onAwarenessUpdate: propaga lo stato "editing"/"viewing" dell'awareness Yjs
 * (impostato dal client su un campo dedicato — vedi CollabEditor, campo
 * `editing`, DIVERSO da `user` che gestisce CollaborationCaret) allo store di
 * presenza.
 *
 * Il `context` di questo payload NON è quello della connessione che ha appena
 * cambiato awareness (è il context del documento, cristallizzato al primo
 * `loadDocument` — verificato in hocuspocus-server.cjs: l'handler registrato
 * su `document.awareness.on("update", ...)` chiude su `hookPayload` del
 * caricamento, non della singola connessione), quindi non possiamo leggere
 * `context.presenceUser` da qui. Correliamo invece i clientId Yjs cambiati
 * (`added`/`updated`/`removed`) alle Connection reali tramite
 * `document.getConnections()` + `document.getClients(connection.webSocket)`
 * (entrambi metodi pubblici di Document, vedi Document.d.ts) per risalire al
 * `socketId` con cui la connessione è già tracciata in presence.ts.
 */
export async function onAwarenessUpdate(data: onAwarenessUpdatePayload): Promise<void> {
  const { document, documentName, added, updated, removed, states } = data;

  const changedClientIds = new Set<number>([...added, ...updated, ...removed]);
  if (changedClientIds.size === 0) return;

  const stateByClientId = new Map(states.map((s) => [s.clientId, s]));

  for (const connection of document.getConnections()) {
    for (const clientId of document.getClients(connection.webSocket)) {
      if (!changedClientIds.has(clientId)) continue;
      const editing = stateByClientId.get(clientId)?.editing === true;
      setPresenceState(documentName, connection.socketId, editing ? "editing" : "viewing");
    }
  }
}

/**
 * Finestra massima di attesa di un long-poll `/revisions/wait` prima di
 * rispondere con un heartbeat (revisione invariata). Ben sotto i timeout di
 * default del server http di Node (`requestTimeout` 300s) e senza nginx di mezzo
 * (il relay Next raggiunge il sidecar direttamente via COLLAB_INTERNAL_URL).
 */
const LONG_POLL_MS = 25_000;

/**
 * onRequest: espone gli endpoint HTTP interni sulla stessa porta websocket del
 * sidecar (nessun secondo server HTTP separato — v3 supporta questo hook a
 * livello di server, passabile in `new Server()` come `onAuthenticate` ecc.):
 * - `GET /presence?organization=<id>` → snapshot presenza di quella azienda (Fase 3, relay in presence/route.ts).
 * - `GET /revisions`       → revisioni per-topic immediate (baseline del relay board).
 * - `GET /revisions/wait`  → long-poll: risponde appena la revisione cambia (push
 *                            istantaneo verso il relay board/events, niente poll).
 * - `POST /publish`        → incrementa la revisione di un topic (chiamato dai service
 *                            dell'app via src/lib/collab/publish.ts a ogni mutazione board).
 *
 * TUTTI SOLO interni (mai esposti al browser): protetti dall'header condiviso
 * `x-collab-secret`, confrontato in tempo costante contro AUTH_SECRET/
 * NEXTAUTH_SECRET (stesso secret di onAuthenticate/ticket — niente nuovo segreto).
 *
 * Nota sul valore di ritorno: dopo che tutti gli `onRequest` hanno girato,
 * Hocuspocus scrive comunque una risposta di default ("Welcome to Hocuspocus!")
 * SE la promise non viene rifiutata. Un reject con valore "falsy" (nessun valore)
 * salta la risposta di default SENZA risultare "truthy" nel catch esterno
 * (`if (error) { throw error; }`) — per questo ritorniamo `Promise.reject()`
 * invece di `throw`, mantenendo lo stesso effetto senza urtare il lint.
 */
export function onRequest(data: onRequestPayload): Promise<void> {
  const { request, response } = data;
  const url = new URL(request.url ?? "/", "http://internal");
  const path = url.pathname;

  if (
    path !== "/presence" &&
    path !== "/revisions" &&
    path !== "/revisions/wait" &&
    path !== "/publish"
  ) {
    // Non è una nostra rotta: proseguendo la chain si arriva al gestore di
    // default di Hocuspocus.
    return Promise.resolve();
  }

  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  const providedHeader = request.headers["x-collab-secret"];
  const provided = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
  if (!secret || !provided || !safeEqualSecret(provided, secret)) {
    response.writeHead(401, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: "unauthorized" }));
    return Promise.reject();
  }

  if (path === "/presence") {
    const organizationId = url.searchParams.get("organization");
    if (!organizationId) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "missing organization" }));
      return Promise.reject();
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(getSnapshot(organizationId)));
    return Promise.reject();
  }

  if (path === "/revisions") {
    const topic = url.searchParams.get("topic");
    const payload = topic ? { [topic]: getRevision(topic) } : getRevisions();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(payload));
    return Promise.reject();
  }

  if (path === "/revisions/wait") {
    // Long-poll: risponde appena la revisione supera `since` (push istantaneo),
    // o dopo LONG_POLL_MS (heartbeat). Il relay ri-emette subito la richiesta.
    const topic = url.searchParams.get("topic") ?? "";
    const sinceRaw = Number(url.searchParams.get("since") ?? "0");
    const since = Number.isFinite(sinceRaw) ? sinceRaw : 0;
    return waitForChange(topic, since, LONG_POLL_MS)
      .then((revision) => {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ [topic]: revision }));
      })
      .then(() => Promise.reject());
  }

  // POST /publish { topic }
  return readJsonBody(request)
    .then((body) => {
      const topic = typeof body.topic === "string" ? body.topic : null;
      if (!topic) {
        response.writeHead(400, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "missing topic" }));
        return;
      }
      const revision = bumpRevision(topic);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ topic, revision }));
    })
    .catch(() => {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "bad request" }));
    })
    .then(() => Promise.reject());
}

/** Legge e parsa il body JSON di una request interna (cap difensivo a 16 KB). */
function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", (chunk: Buffer | string) => {
      raw += chunk;
      if (raw.length > 16_384) reject(new Error("body too large"));
    });
    request.on("end", () => {
      try {
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (error) {
        reject(error instanceof Error ? error : new Error("invalid json"));
      }
    });
    request.on("error", reject);
  });
}

/** Confronto in tempo costante di due segreti di lunghezza eventualmente diversa. */
function safeEqualSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * sha256 esadecimale di una stringa — usato per impronte di contenuto, non
 * per segreti (nessun bisogno di confronto a tempo costante qui: vedi
 * `fetchDocument`/`storeDocument`, dove serve solo rilevare una divergenza
 * tra la colonna origine e l'ultimo stato Yjs persistito).
 */
function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/**
 * fetch della Database extension: stato iniziale di un documento Yjs.
 *
 * Se esiste già uno stato persistito (`CollabDoc`), lo ritorna. Altrimenti
 * ritorna `null`: Hocuspocus crea un Y.Doc vuoto per la stanza, che il CLIENT
 * popola dal contenuto della colonna origine al primo `synced` (seeding
 * client-side, pattern ufficiale TipTap — vedi CollabEditor in
 * src/components/editor/collab-editor.tsx). Il vecchio seeding lato server
 * (via `seedYDocFromContent`) è stato rimosso: era fragile perché avveniva
 * PRIMA che il client sapesse se il documento fosse davvero vuoto o già
 * sincronizzato da un altro client, e perché lasciava l'utente senza
 * contenuto quando il WS non era raggiungibile (nessun fallback possibile
 * lato server). Nota: il primo utente che apre un campo con sidecar/WS
 * raggiungibile lo semina dalla colonna DB; chi lo apre poi trova già lo
 * stato `CollabDoc` persistito dal primo `store`.
 *
 * Riconciliazione hash (fix divergenza fonte-di-verità): se il WS/sidecar era
 * irraggiungibile, l'utente ha comunque potuto salvare tramite l'editor di
 * fallback (form-submitted, vedi FallbackEditor in collab-editor.tsx), che
 * scrive SOLO la colonna origine — mai `CollabDoc`. Se una riga `CollabDoc`
 * esiste già da una sessione collaborativa precedente, senza questo controllo
 * il suo `state` (Yjs, ormai stantio) verrebbe restituito qui e "vincerebbe"
 * sul contenuto appena salvato in fallback (il client semina da `fallbackValue`
 * SOLO se il frammento condiviso è vuoto — vedi onSynced in collab-editor.tsx
 * — quindi uno stato Yjs non vuoto ma stantio non verrebbe mai risistemato).
 * Per rilevare questo caso confrontiamo l'hash della colonna origine ATTUALE
 * con `contentHash` salvato insieme all'ultimo `store`: se non combaciano, la
 * colonna è stata modificata "da fuori" (fallback) dopo l'ultimo store
 * collaborativo → la colonna è autoritativa, la riga `CollabDoc` è stantia e
 * va scartata (eliminata) così Hocuspocus riparte da un Y.Doc vuoto e il
 * client la riseminerà da `fallbackValue` (che è proprio il contenuto salvato
 * in fallback). Righe legacy con `contentHash` ancora `null` (create prima di
 * questa migrazione, o mai passate da un `store` con hash) sono trattate come
 * "in sync" per non forzare un re-seed di massa al primo deploy.
 */
export async function fetchDocument(data: fetchPayload): Promise<Uint8Array | null> {
  return withOrganization(organizationIdOf(data.context), () => fetchDocumentInOrganization(data));
}

async function fetchDocumentInOrganization(data: fetchPayload): Promise<Uint8Array | null> {
  const { documentName } = data;
  const row = await prisma.collabDoc.findUnique({
    where: { name: documentName },
    select: { state: true, contentHash: true },
  });
  if (!row) return null;

  if (row.contentHash != null) {
    const parsed = parseDocName(documentName);
    // difensivo: un docName persistito in CollabDoc è già passato da
    // parseDocName al momento dello store, quindi qui non dovrebbe mai essere
    // null — ma se lo fosse (registro cambiato nel frattempo) non possiamo
    // ricalcolare l'hash: meglio restituire lo stato così com'è che rompere.
    if (parsed) {
      const { field, id } = parsed;
      const current = await delegate(prisma, field.table).findUnique({
        where: { id },
        select: { [field.column]: true },
      });
      const currentValue = (current?.[field.column] as string | null) ?? "";
      const currentHash = sha256Hex(currentValue);

      if (currentHash !== row.contentHash) {
        // La colonna origine è stata scritta "da fuori" (salvataggio di
        // fallback mentre il WS era giù) dopo l'ultimo store collaborativo:
        // il CollabDoc è stantio e diventa fuorviante — lo eliminiamo così
        // Hocuspocus vede un Y.Doc vuoto e il client riseminerà dalla colonna
        // (autoritativa) invece di essere shadowato dallo stato Yjs vecchio.
        await prisma.collabDoc.delete({ where: { name: documentName } }).catch(() => {
          // Race benigna: un altro processo/hook può averla già rimossa
          // (es. afterUnloadDocument concorrente) — nessun problema, l'esito
          // che ci interessa (null, quindi niente stato stantio) è comunque
          // quello che ritorniamo.
        });
        return null;
      }
    }
  }

  return row.state;
}

/**
 * store della Database extension: write-back debounced (vedi `debounce`/
 * `maxDebounce` in services/collab/index.ts, config a livello di server — la
 * Database extension di @hocuspocus/extension-database non ha un debounce
 * proprio, il debounce di `onStoreDocument` è responsabilità del server).
 *
 * Persiste sia lo stato Yjs autoritativo (CollabDoc, per riprendere la
 * collaborazione) sia la proiezione HTML sanitizzata sulla colonna origine
 * (Note.content, ecc. — per tutte le viste dell'app che non passano dal
 * sidecar). Usa `data.document` (già il Y.Doc autoritativo della stanza,
 * dato che `state` è semplicemente `Y.encodeStateAsUpdate(data.document)` —
 * vedi Database.onStoreDocument in @hocuspocus/extension-database) invece di
 * ri-decodificare `state` in un Y.Doc temporaneo: stesso risultato, un
 * passaggio in meno.
 */
export async function storeDocument(data: storePayload): Promise<void> {
  // Mai rigettare: Hocuspocus chiama lo store dal timer di debounce senza
  // attenderlo e rilancia l'errore, quindi un throw qui (blip del DB, canvas
  // malformato, schema obsoleto) diventa un unhandledRejection che spegne
  // l'intero sidecar, per tutti i documenti. Si logga e basta: lo store
  // successivo (prossima modifica, o l'unload) riprova. Anche l'azienda
  // mancante nel contesto finisce nel log e basta.
  try {
    await withOrganization(organizationIdOf(data.context), () => storeDocumentOrThrow(data));
  } catch (error) {
    console.error(`[collab] store fallito per "${data.documentName}":`, error);
  }
}

async function storeDocumentOrThrow(data: storePayload): Promise<void> {
  const { documentName, state, document, context } = data;
  const organizationId = organizationIdOf(context);

  const parsed = parseDocName(documentName);
  if (!parsed) return; // difensivo: non dovrebbe accadere, vedi fetchDocument.
  const { field, id } = parsed;

  // Guardia di dimensione (fix DoS, Fase 5 hardening): controllata PRIMA di
  // qualunque scrittura, sia sullo stato Yjs grezzo (economico, evita di
  // sanitizzare/renderizzare un documento già abnorme) sia sull'HTML derivato
  // (che per via del markup può essere più grande dello stato binario). Se
  // sopra soglia, il write-back di questo giro viene scartato — il documento
  // resta comunque caricato/sincronizzato in memoria tra i client connessi,
  // solo non viene persistito finché non torna sotto soglia (es. contenuto
  // rimosso), invece di far crescere senza limite CollabDoc.state o la
  // colonna sorgente.
  const maxBytes = maxStoreBytes(field.kind);
  if (state.byteLength > maxBytes) {
    console.warn(
      `[collab] store scartato per "${documentName}": stato Yjs di ${state.byteLength} byte oltre il limite di ${maxBytes} byte`,
    );
    return;
  }

  const userId = (context as { user?: { id?: string } } | undefined)?.user?.id ?? null;

  // Proiezione fallita (tipicamente: il client ha nodi che lo schema di QUESTO
  // sidecar non conosce, cioè app aggiornata prima del sidecar): si salva
  // comunque lo stato Yjs, che è binario e indipendente dallo schema, e si
  // salta il resto del giro (colonna, audit, mention). `contentHash` resta
  // quello di prima: la colonna non cambia, quindi fetchDocument continua a
  // considerare lo stato in sync invece di scartarlo e riseminare dalla
  // colonna vecchia. Il primo store con lo schema giusto riallinea tutto.
  let projected: string;
  try {
    projected =
      field.kind === "canvas"
        ? canvasSceneJson(document)
        : field.kind === "sheet"
          ? sheetSnapshotJson(document)
          : sanitizeHtml(ydocToHtml(document), SANITIZE_OPTIONS);
  } catch (error) {
    console.error(
      `[collab] proiezione fallita per "${documentName}" (schema del sidecar obsoleto?): salvo solo lo stato Yjs`,
      error,
    );
    await prisma.collabDoc.upsert({
      where: { name: documentName },
      create: { name: documentName, organizationId, state: Buffer.from(state), updatedBy: userId, contentHash: null },
      update: { state: Buffer.from(state), version: { increment: 1 }, updatedBy: userId },
    });
    return;
  }
  const projectedBytes = Buffer.byteLength(projected, "utf8");
  if (projectedBytes > maxBytes) {
    console.warn(
      `[collab] store scartato per "${documentName}": proiezione di ${projectedBytes} byte oltre il limite di ${maxBytes} byte`,
    );
    return;
  }

  // Fase 4 (@mention nei campi collaborativi): lettura della riga origine
  // PRIMA della transazione sotto — cattura il valore "prev" della colonna
  // (per il diff mention) insieme a label/colonne extra necessarie a comporre
  // la notifica (vedi CollabField.labelColumn/mentionPath/linkExtraColumns in
  // registry.ts). Solo per richtext: il canvas non ha mention (kind "canvas",
  // niente labelColumn/mentionPath nel registro). In try/catch a sé: una
  // lettura fallita qui (blip DB) non deve impedire lo store del documento
  // sotto — semplicemente niente diff/notifica per questo giro.
  const isFirstStoreForDoc = !auditedDocNames.has(documentName);

  // Il canvas non ha mention, ma al primo store serve comunque la riga per
  // dare un contenuto alla entry di audit. Solo al primo store: negli store
  // successivi della stessa sessione l'audit non viene riscritto, e questa
  // lettura sarebbe una query per ogni debounce a vuoto.
  let mentionSourceRow: Record<string, unknown> | null = null;
  if (field.kind === "richtext" || isFirstStoreForDoc) {
    try {
      const select: Record<string, true> = { [field.column]: true };
      if (field.labelColumn) select[field.labelColumn] = true;
      for (const col of field.linkExtraColumns ?? []) select[col] = true;
      mentionSourceRow = await delegate(prisma, field.table).findUnique({ where: { id }, select });
    } catch (error) {
      console.error(`[collab] lettura pre-store per mention fallita su "${documentName}":`, error);
    }
  }

  // Buffer.from(state) invece di passare `state` (Buffer<ArrayBufferLike>)
  // direttamente: il tipo generato da Prisma per una colonna Bytes vuole
  // Uint8Array<ArrayBuffer>, che esclude uno SharedArrayBuffer sottostante —
  // Buffer.from copia in un nuovo Buffer<ArrayBuffer>, sempre compatibile.
  // Dimensioni del contenuto per la entry di audit. Calcolate solo al primo
  // store della sessione (l'unico che scrive audit) e fuori dalla transazione:
  // `parseScene` sul valore precedente di un canvas non deve girare a ogni
  // debounce né allungare la transazione di write-back.
  let auditPayload: ReturnType<typeof collabAuditPayload> | null = null;
  if (isFirstStoreForDoc) {
    const precedente = mentionSourceRow?.[field.column];
    const testoPrecedente = typeof precedente === "string" ? precedente : "";
    auditPayload = collabAuditPayload(
      field,
      mentionSourceRow,
      field.kind === "canvas"
        ? {
            prima: parseScene(testoPrecedente).elements.length,
            dopo: elementsFromDoc(document).length,
          }
        : field.kind === "sheet"
          ? {
              prima: filledCells(parseSheetContent(testoPrecedente).cells),
              dopo: filledCells(sheetFromDoc(document).cells),
            }
          : { prima: testoPrecedente.length, dopo: projected.length },
    );
  }

  const stateBuffer = Buffer.from(state);

  // Impronta della colonna origine appena scritta (stesso valore `html` che
  // finisce nella colonna sotto): persistita insieme allo stato Yjs così
  // `fetchDocument` può in futuro rilevare se la colonna è stata modificata
  // "da fuori" (salvataggio di fallback col WS giù) rispetto a questo store —
  // vedi commento di riconciliazione in `fetchDocument`.
  const contentHash = sha256Hex(projected);

  await transaction(async (tx) => {
    await tx.collabDoc.upsert({
      where: { name: documentName },
      create: { name: documentName, organizationId, state: stateBuffer, updatedBy: userId, contentHash },
      update: { state: stateBuffer, version: { increment: 1 }, updatedBy: userId, contentHash },
    });

    // UPDATE grezzo, NON `delegate(tx, field.table).update(...)`: quest'ultimo,
    // sui modelli con `@updatedAt`, ribatte SEMPRE `updatedAt = now()` — anche
    // qui, dove la scrittura non è una modifica "vera" agli occhi del form
    // (titolo/stato/assegnatario…) ma solo la proiezione del contenuto
    // collaborativo, già visibile live agli altri editor via Yjs. Se
    // `updatedAt` si muovesse a ogni debounce (spesso al secondo mentre si
    // scrive), il lock ottimistico del form (`expectedUpdatedAt`, vedi
    // task.repository.ts) andrebbe in conflitto spurio ad ogni salvataggio
    // successivo di un campo non collaborativo (titolo, priorità…), con un
    // "Modificato da un altro utente" permanente finché non si ricarica.
    // `modelNameOf`/`field.column` vengono dal registro (Fase 0, letterali
    // chiusi in registry.ts — non input utente): sicuro da interpolare come
    // identificatore SQL via `Prisma.raw`. Il filtro per azienda c'è anche qui:
    // l'estensione non vede il SQL grezzo.
    await tx.$executeRaw`UPDATE ${Prisma.raw(`"${modelNameOf(field)}"`)} SET ${Prisma.raw(`"${field.column}"`)} = ${projected} WHERE "id" = ${id} AND "organizationId" = ${organizationId}`;

    // Audit coalescente: un solo "collab.edit" per sessione di editing (finché
    // il documento resta caricato in memoria — non per singola mutazione).
    // Deviazione intenzionale dalla regola generale "ogni mutazione produce un
    // AuditLog" (vedi CLAUDE.md): un editor collaborativo genera un `store`
    // per ogni intervallo di debounce, spesso al secondo — loggare ognuno
    // sommergerebbe l'audit log senza aggiungere segnale utile.
    if (isFirstStoreForDoc) {
      await tx.auditLog.create({
        data: {
          organizationId,
          userId,
          action: "collab.edit",
          entityType: modelNameOf(field),
          entityId: id,
          ...auditPayload,
        },
      });
    }
  });

  if (isFirstStoreForDoc) auditedDocNames.add(documentName);

  // Fase 4: diff mention + notifiche, DOPO il commit della transazione sopra
  // (lo store del documento è già al sicuro a questo punto). Best-effort
  // assoluto (stessa dottrina degli AuditLog qui sopra): qualunque errore in
  // questo blocco viene loggato e ingoiato, mai propagato al chiamante
  // Hocuspocus. Cut V1 (documentato anche nel piano): solo questo percorso —
  // il salvataggio collaborativo via sidecar — genera notifiche di mention;
  // il salvataggio di fallback (WS irraggiungibile, form-submit diretto sulla
  // colonna, vedi FallbackEditor in collab-editor.tsx) scrive la colonna ma
  // non passa mai da `storeDocument`, quindi non diffa/notifica.
  if (field.kind === "richtext" && mentionSourceRow && field.labelColumn && field.mentionPath) {
    try {
      const prevValue = mentionSourceRow[field.column] as string | null;
      const added = diffMentionIds(prevValue, projected);

      // Un id citato nell'HTML non è un destinatario: deve essere membro
      // dell'azienda del documento (la Membership è filtrata dal contesto).
      const members = new Set(
        added.length === 0
          ? []
          : (await prisma.membership.findMany({ where: { userId: { in: added } }, select: { userId: true } })).map(
              (m) => m.userId,
            ),
      );
      const recipients = added.filter((userId) => members.has(userId));

      if (recipients.length > 0) {
        // Attribuzione dagli editor RECENTI (vedi presence.getRecentEditors):
        // lo store è debounced (2s, max 10s) mentre l'awareness "editing" del
        // client scade dopo 1.5s di inattività — al momento del diff chi ha
        // appena scritto non risulta più "editing" (bug: titolo sempre
        // generico). La finestra copre il maxDebounce con margine. UN solo
        // editor recente → mention attribuita; zero o più di uno → generica.
        // `buildMentionNotifications` fa tutto il resto (incl. esclusione
        // self-mention).
        const recentEditors = getRecentEditors(documentName, MENTION_ATTRIBUTION_WINDOW_MS);
        const editingUserIds = recentEditors.map((e) => e.userId);
        const editingUserNames = Object.fromEntries(
          recentEditors.map((e) => [e.userId, e.name]),
        );
        const label = (mentionSourceRow[field.labelColumn] as string | null) ?? "(senza titolo)";

        const rows = buildMentionNotifications({
          added: recipients,
          editingUserIds,
          editingUserNames,
          entityType: field.entity,
          entityId: id,
          label,
          url: field.mentionPath(id, mentionSourceRow),
        });

        // Stesso Prisma del sidecar (services/collab/prisma.ts), stesso
        // schema dell'app: `prisma.notification` soddisfa `NotificationDelegate`
        // via cast strutturale (stesso pattern di `AnyDelegate` sopra e di
        // notification.repository.ts lato app).
        const notifiedUserIds = await createNotificationsDeduped(
          prisma.notification as unknown as NotificationDelegate,
          rows,
          organizationId,
        );

        // Bump diretto (locale, no HTTP): il sidecar è lo stesso processo che
        // possiede lo store delle revisioni (revisions.ts) — a differenza di
        // publishTopic (src/lib/collab/publish.ts, usato dall'APP per
        // raggiungere il sidecar via rete), qui non serve alcuna chiamata di
        // rete, solo `userTopic` (funzione pura) per calcolare il nome del topic.
        for (const notifiedUserId of notifiedUserIds) {
          bumpRevision(userTopic(notifiedUserId));
        }
      }
    } catch (error) {
      console.error(`[collab] notifica mention fallita per "${documentName}":`, error);
    }
  }
}

/**
 * Ripulisce lo stato di coalescing dell'audit e la presenza (Fase 3) quando
 * la stanza viene scaricata (ultima connessione disconnessa). Safety net per
 * la presenza: `onDisconnect` dovrebbe già aver rimosso ogni connessione
 * singolarmente, questo copre eventuali disallineamenti (es. processo
 * riavviato con connessioni fantasma mai ripulite).
 */
export async function afterUnloadDocument(data: afterUnloadDocumentPayload): Promise<void> {
  auditedDocNames.delete(data.documentName);
  clearPresence(data.documentName);
}

/** Celle con qualcosa scritto: la misura di un foglio nella entry di audit. */
function filledCells(cells: Record<string, { input?: string }>): number {
  return Object.values(cells).filter((cell) => cell.input !== undefined).length;
}
