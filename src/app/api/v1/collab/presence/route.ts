import type { PresenceSnapshot } from "@/lib/collab/presence-types";
import { isCommunicationHiddenFrom, type VisibilityDb } from "@/modules/communications/communication.visibility";
import { canViewCollabField } from "@/lib/collab/authorize";
import { parseDocName, type ParsedDoc } from "@/lib/collab/registry";
import { startSseKeepalive, withSseAuth } from "@/lib/collab/sse-relay";
import type { CurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";

/**
 * Relay SSE della presenza sui documenti collaborativi (Fase 3).
 *
 * Architettura: `CollabEditor`/`PresenceProvider` (client) → questo endpoint
 * (SSE, same-origin: nessuna modifica CSP, `connect-src 'self'` già la
 * consente) → poll HTTP verso il sidecar Hocuspocus (`GET /presence`
 * sull'endpoint interno esposto da `onRequest`, vedi services/collab/hooks.ts)
 * → store di presenza in-memory del sidecar (services/collab/presence.ts).
 *
 * Non streammiamo passivamente gli eventi del sidecar (che non ne emette:
 * `/presence` è un endpoint HTTP request/response, non un canale persistente):
 * questo handler fa lui stesso da poller, ad intervalli regolari, e inoltra al
 * browser solo quando lo snapshot (filtrato) cambia rispetto all'ultimo invio.
 *
 * `force-dynamic`: un endpoint SSE non deve mai essere ottimizzato staticamente
 * da Next (ogni richiesta apre un nuovo stream long-lived legato all'utente).
 */
export const dynamic = "force-dynamic";

/** Intervallo di poll verso il sidecar. ~2s: presenza "quasi realtime", non un requisito hard-realtime. */
const POLL_INTERVAL_MS = 2000;

/** Timeout di un singolo poll al sidecar: un sidecar appeso non deve fermare la presenza. */
const SIDECAR_TIMEOUT_MS = 5000;

export function GET() {
  return withSseAuth((user) => buildPresenceStream(user));
}

function buildPresenceStream(user: CurrentUser): Response {
  const encoder = new TextEncoder();
  let lastPayload: string | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopKeepalive: (() => void) | undefined;
  let closed = false;
  // Un poll alla volta: se il sidecar o il DB rallentano, i tick non si
  // accumulano (ognuno terrebbe una fetch e una query in volo).
  let polling = false;
  const abort = new AbortController();
  // I tick girano dopo che la richiesta è tornata, fuori dal suo contesto:
  // l'azienda si cattura ora e si riapre a ogni tick.
  const organizationId = user.organizationId;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // La presenza scrive solo quando cambia: senza keepalive nginx
      // chiuderebbe lo stream dopo 60s di silenzio.
      stopKeepalive = startSseKeepalive(controller);

      const tick = () => withOrganization(organizationId, runTick);
      const runTick = async () => {
        if (closed || polling) return;
        polling = true;
        try {
          const snapshot = await fetchFilteredSnapshot(user, abort.signal);
          const payload = JSON.stringify(snapshot);
          // Invia solo se cambiato dall'ultimo tick: confronto JSON economico,
          // evita di riempire lo stream con eventi identici ogni 2s quando
          // nessuno sta guardando/modificando nulla di nuovo.
          if (closed || payload === lastPayload) return;
          lastPayload = payload;
          try {
            controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
          } catch {
            // Il controller può essere già chiuso (client disconnesso appena
            // prima del tick): ignoriamo, la cancellazione dell'interval è
            // comunque già in corso via `cancel()`.
          }
        } finally {
          polling = false;
        }
      };

      // Primo invio immediato (anche vuoto) così il client sa subito che il
      // canale è aperto, invece di aspettare il primo intervallo.
      void tick();
      timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
    },
    cancel() {
      closed = true;
      if (timer) clearInterval(timer);
      stopKeepalive?.();
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}

/**
 * Interroga il sidecar per lo snapshot di presenza corrente e lo filtra alle
 * sole stanze che l'utente può leggere.
 *
 * Fallisce in modo silenzioso (snapshot vuoto) se il sidecar è irraggiungibile
 * o non configurato: la presenza è un arricchimento UI, non deve mai far
 * fallire la pagina che la consuma. Ritenta al prossimo tick.
 */
async function fetchFilteredSnapshot(
  user: CurrentUser,
  signal: AbortSignal,
): Promise<PresenceSnapshot> {
  const base = process.env.COLLAB_INTERNAL_URL;
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!base || !secret) return {};

  try {
    const res = await fetch(`${base}/presence?organization=${encodeURIComponent(user.organizationId)}`, {
      headers: { "x-collab-secret": secret },
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(SIDECAR_TIMEOUT_MS)]),
    });
    if (!res.ok) return {};
    const snapshot = (await res.json()) as PresenceSnapshot;
    // `await` esplicito (non un semplice `return filterSnapshotForUser(...)`):
    // la funzione è asincrona (query DB per la privacy per-item, vedi sotto) e
    // deve restare dentro questo `try` perché un eventuale errore DB ricada
    // sul fallback silenzioso `catch => {}` invece di propagarsi come
    // rejection non gestita fuori da questa funzione.
    return await filterSnapshotForUser(snapshot, user);
  } catch {
    return {};
  }
}

/**
 * Accessor generico ai modelli Prisma il cui nome è noto solo a runtime
 * (`CollabField.table`), stesso pattern di `AnyDelegate` in
 * services/collab/hooks.ts — qui limitato a `findMany` perché serve solo a
 * caricare in batch owner/assignee delle entità con `itemPolicy: "privacy"`.
 */
type AnyDelegate = {
  findMany: (args: {
    where: { id: { in: string[] } };
    select: Record<string, true>;
  }) => Promise<Record<string, unknown>[]>;
};

function delegate(table: string): AnyDelegate {
  return (prisma as unknown as Record<string, AnyDelegate>)[table];
}

/**
 * Le policy che richiedono di caricare il genitore per decidere la visibilità
 * (non basta l'accesso al modulo): `"privacy"` (task privato) e `"noteVisibility"`
 * (nota privata). Le altre (`moduleOnly`/`creatorOrManage`) sono visibili a
 * chiunque abbia lettura sul modulo, senza query aggiuntive.
 */
function isPerItemPolicy(policy: string): boolean {
  return policy === "privacy" || policy === "noteVisibility";
}

/** Owner/assignee/visibilità/soft-delete minimi per `canViewCollabField` di un'entità per-item. */
interface ItemParent {
  deletedAt: Date | null;
  ownerId: string | null;
  assignedToId: string | null;
  isPublic: boolean | null;
  allowedViewerIds: string[] | null;
}

/**
 * Carica in batch (un `findMany` per tabella coinvolta, non una query per
 * stanza) i dati di owner/assignee/visibilità/soft-delete delle entità con
 * policy per-item (`privacy`, `noteVisibility`) presenti nello snapshot. Scritto
 * generico su tutto il registro, non hardcoded su una tabella.
 *
 * Chiave della mappa risultato: `"<table>:<id>"`, univoca anche se in futuro
 * più entità con id uguali di tabelle diverse dovessero coesistere (non può
 * succedere con id cuid, ma evita l'assunzione).
 */
async function loadItemParents(
  entries: { parsed: ParsedDoc }[],
): Promise<Map<string, ItemParent>> {
  const idsByTable = new Map<string, Set<string>>();
  const columnsByTable = new Map<
    string,
    { ownerColumn?: string; assignedColumn?: string; isPublicColumn?: string; allowedViewersColumn?: string }
  >();

  for (const { parsed } of entries) {
    const { field, id } = parsed;
    if (!isPerItemPolicy(field.itemPolicy)) continue;
    if (!idsByTable.has(field.table)) idsByTable.set(field.table, new Set());
    idsByTable.get(field.table)!.add(id);
    columnsByTable.set(field.table, {
      ownerColumn: field.ownerColumn,
      assignedColumn: field.assignedColumn,
      isPublicColumn: field.isPublicColumn,
      allowedViewersColumn: field.allowedViewersColumn,
    });
  }

  const result = new Map<string, ItemParent>();
  if (idsByTable.size === 0) return result;

  await Promise.all(
    Array.from(idsByTable.entries()).map(async ([table, ids]) => {
      const { ownerColumn, assignedColumn, isPublicColumn, allowedViewersColumn } =
        columnsByTable.get(table)!;
      const select: Record<string, true> = { id: true, deletedAt: true };
      if (ownerColumn) select[ownerColumn] = true;
      if (assignedColumn) select[assignedColumn] = true;
      if (isPublicColumn) select[isPublicColumn] = true;
      if (allowedViewersColumn) select[allowedViewersColumn] = true;

      const rows = await delegate(table).findMany({
        where: { id: { in: Array.from(ids) } },
        select,
      });

      for (const row of rows) {
        result.set(`${table}:${row.id as string}`, {
          deletedAt: (row.deletedAt as Date | null) ?? null,
          ownerId: ownerColumn ? ((row[ownerColumn] as string | null) ?? null) : null,
          assignedToId: assignedColumn ? ((row[assignedColumn] as string | null) ?? null) : null,
          isPublic: isPublicColumn ? ((row[isPublicColumn] as boolean | null) ?? null) : null,
          allowedViewerIds: allowedViewersColumn
            ? ((row[allowedViewersColumn] as string[] | null) ?? null)
            : null,
        });
      }
    }),
  );

  return result;
}

/**
 * Filtro dello snapshot alle stanze che l'utente è autorizzato a leggere,
 * stessa autorizzazione applicata dal sidecar all'upgrade websocket
 * (`onAuthenticate` → `canViewCollabField`, vedi services/collab/hooks.ts e
 * src/lib/collab/authorize.ts) — non solo un controllo di modulo.
 *
 * Per le entità con `itemPolicy: "moduleOnly"`/`"creatorOrManage"`
 * `canViewCollabField` equivale a `hasModuleAccess(..., "read")` (nessuna
 * query aggiuntiva: gli item restano visibili a chiunque abbia accesso al
 * modulo). Le policy per-item (`privacy` per il task privato, `noteVisibility`
 * per la nota privata) hanno invece bisogno di owner/visibilità del genitore,
 * caricati qui in batch da `loadItemParents` — senza questo controllo la
 * presenza rivelerebbe esistenza/id e chi sta guardando/modificando un item
 * privato anche a chi non potrebbe aprirne la stanza collaborativa.
 *
 * Fail-closed: un'entità per-item cancellata/soft-eliminata o non trovata
 * (es. rimossa dopo l'apertura della stanza) viene esclusa a prescindere dal
 * permesso, mirror del comportamento di `onAuthenticate` che rifiuta la
 * connessione quando il genitore non esiste.
 */
async function filterSnapshotForUser(
  snapshot: PresenceSnapshot,
  user: CurrentUser,
): Promise<PresenceSnapshot> {
  const parsedEntries = Object.keys(snapshot)
    .map((docName) => ({ docName, parsed: parseDocName(docName) }))
    .filter((entry): entry is { docName: string; parsed: ParsedDoc } => entry.parsed !== null);

  const itemParents = await loadItemParents(parsedEntries);

  const filtered: PresenceSnapshot = {};
  for (const { docName, parsed } of parsedEntries) {
    const { field, id } = parsed;

    if (isPerItemPolicy(field.itemPolicy)) {
      const parent = itemParents.get(`${field.table}:${id}`);
      if (!parent || parent.deletedAt) continue;
      if (!canViewCollabField(user, field, parent)) continue;
    } else if (!canViewCollabField(user, field, null)) {
      continue;
    }

    // Un'email non abbinata di un collega non compare nemmeno in presenza.
    if (
      field.table === "communication" &&
      (await isCommunicationHiddenFrom(prisma as unknown as VisibilityDb, user, id))
    ) {
      continue;
    }

    filtered[docName] = snapshot[docName];
  }
  return filtered;
}
