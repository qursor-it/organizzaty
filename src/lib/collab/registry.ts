import type { ModuleKey } from "@/lib/access-control/modules";

/**
 * Registro dei campi collaborativi (editing realtime via Yjs, sidecar Fase 1).
 *
 * IMPORTANTE: questo file deve restare framework-free (niente `next/*`,
 * `server-only`, React o runtime Prisma) perché è condiviso tra l'app Next.js
 * e il sidecar Node standalone. Importiamo solo il *tipo* `ModuleKey`.
 *
 * Ogni entrata mappa un campo di un modello Prisma (colonna che contiene la
 * proiezione HTML/testo del contenuto) alla policy di autorizzazione da
 * applicare quando un utente prova ad aprire/modificare quel documento
 * collaborativo. Vedi authorize.ts per l'uso di `itemPolicy`.
 */

/** Pattern di autorizzazione applicato a un campo collaborativo (vedi authorize.ts). */
export type ItemPolicy = "creatorOrManage" | "privacy" | "moduleOnly" | "noteVisibility";

/** Tipo di contenuto collaborativo — discrimina proiezione e binding client. */
export type CollabKind = "richtext" | "canvas" | "sheet";

/** Definizione di un singolo campo collaborativo nel registro. */
export interface CollabField {
  /** Nome dell'entità nel docName (es. "note", "canvas", "quote"). */
  entity: string;
  /**
   * Segmento esplicito di campo nel docName (es. "terms" in "quote:<id>:terms").
   * Assente solo per "note" e "canvas", le entità a campo singolo che usano
   * il docName a due segmenti "<entity>:<id>".
   */
  field?: string;
  /** Tipo di contenuto: "richtext" (default), "canvas" o "sheet". */
  kind: CollabKind;
  /** Accessor Prisma del modello (`prisma.<table>`), es. "note", "fixedCost". */
  table: string;
  /** Nome del campo id del modello. Sempre "id" in questo schema. */
  idField: "id";
  /** Colonna del modello con la proiezione HTML/testo del contenuto collaborativo. */
  column: string;
  /** Modulo di autorizzazione (vedi src/lib/access-control/modules.ts). */
  module: ModuleKey;
  /** Pattern di autorizzazione per la mutazione del campo (vedi authorize.ts). */
  itemPolicy: ItemPolicy;
  /**
   * Colonna che identifica proprietario/autore dell'entità, richiesta quando
   * `itemPolicy` è "creatorOrManage" o "privacy".
   */
  ownerColumn?: string;
  /**
   * Colonna che identifica l'assegnatario dell'entità (es. Task.assignedToId),
   * usata solo da `itemPolicy: "privacy"` per mirroring di `canAccessItem`
   * (un task privato resta modificabile anche dal suo assegnatario, non solo
   * dal proprietario — vedi authorize.ts).
   */
  assignedColumn?: string;
  /**
   * Colonna booleana di visibilità pubblica (es. Note.isPublic), richiesta da
   * `itemPolicy: "noteVisibility"`.
   */
  isPublicColumn?: string;
  /**
   * Colonna scalare `String[]` con gli id degli utenti autorizzati a vedere/editare
   * (es. Note.allowedViewerIds), richiesta da `itemPolicy: "noteVisibility"`.
   */
  allowedViewersColumn?: string;
  /**
   * Colonna col titolo/nome umano dell'entità, usata come `label` nel titolo
   * della notifica mention (es. "«Marco» ti ha menzionato in «Roadmap»").
   * Assente per `kind: "canvas"` (stesso pattern di opzionalità delle colonne
   * legate a `itemPolicy` sopra: il campo che serve dipende da un'altra
   * proprietà della entry, non da un tipo discriminato separato — coerente
   * col resto di questa interfaccia). Richiesta per ogni entry `richtext`
   * (vedi test di registry.ts che lo verifica).
   */
  labelColumn?: string;
  /**
   * Costruisce il percorso relativo di dettaglio per il deep-link della
   * notifica mention (mai un URL assoluto, vedi buildMentionNotifications).
   * `row` è la stessa riga letta per `labelColumn`/`linkExtraColumns` (Fase 4,
   * vedi services/collab/hooks.ts storeDocument) — così un'entità come Task
   * può comporre il percorso da `code` invece che dal solo `id`. Assente per
   * `kind: "canvas"`, richiesta per ogni entry `richtext`.
   */
  mentionPath?: (id: string, row: Record<string, unknown>) => string;
  /**
   * Colonne aggiuntive (oltre a `column`/`labelColumn`) da leggere sulla riga
   * origine perché servono a `mentionPath` (es. `code` per Task, `clientId`/
   * `leadId` per Communication). Assente = nessuna colonna extra necessaria.
   */
  linkExtraColumns?: string[];
}

/**
 * Registro dei campi collaborativi. Ordine non significativo.
 *
 * `communication.body`: la colonna autore è `createdById` (non esiste un
 * `authorId`/`ownerId` dedicato sul modello Communication — vedi
 * prisma/schema.prisma), riusata qui come ownerColumn per il pattern
 * "creatorOrManage" (stesso comportamento di canEditNote).
 */
export const COLLAB_FIELD_REGISTRY: CollabField[] = [
  {
    entity: "note",
    kind: "richtext",
    table: "note",
    idField: "id",
    column: "content",
    module: "notes",
    itemPolicy: "noteVisibility",
    ownerColumn: "authorId",
    isPublicColumn: "isPublic",
    allowedViewersColumn: "allowedViewerIds",
    labelColumn: "title",
    mentionPath: (id) => `/dashboard/note/${id}`,
  },
  {
    entity: "canvas",
    kind: "canvas",
    table: "note",
    idField: "id",
    column: "content",
    module: "notes",
    itemPolicy: "noteVisibility",
    ownerColumn: "authorId",
    isPublicColumn: "isPublic",
    allowedViewersColumn: "allowedViewerIds",
  },
  {
    // Note di tipo foglio (BOARD-46): stessa colonna e stessa policy delle
    // altre note, proiezione JSON del foglio (vedi collab/sheet.ts).
    entity: "sheet",
    kind: "sheet",
    table: "note",
    idField: "id",
    column: "content",
    module: "notes",
    itemPolicy: "noteVisibility",
    ownerColumn: "authorId",
    isPublicColumn: "isPublic",
    allowedViewersColumn: "allowedViewerIds",
  },
  {
    entity: "task",
    field: "description",
    kind: "richtext",
    table: "task",
    idField: "id",
    column: "description",
    module: "tasks",
    itemPolicy: "privacy",
    ownerColumn: "ownerId",
    assignedColumn: "assignedToId",
    labelColumn: "title",
    // Il codice (es. "HUB-12") ha priorità sull'id nudo: stesso percorso già
    // usato altrove per il deep-link a un task (vedi comment.service.ts
    // notifyCommentEvents e task/[id]/page.tsx, che accetta indifferentemente
    // codice o id — vedi task.service.ts getTask).
    mentionPath: (id, row) => `/dashboard/task/${(row.code as string | null) ?? id}`,
    linkExtraColumns: ["code"],
  },
  {
    entity: "project",
    field: "description",
    kind: "richtext",
    table: "project",
    idField: "id",
    column: "description",
    module: "projects",
    itemPolicy: "moduleOnly",
    labelColumn: "name",
    mentionPath: (id) => `/dashboard/progetti/${id}`,
  },
  {
    entity: "client",
    field: "notes",
    kind: "richtext",
    table: "client",
    idField: "id",
    column: "notes",
    module: "clients",
    itemPolicy: "moduleOnly",
    labelColumn: "name",
    mentionPath: (id) => `/dashboard/clienti/${id}`,
  },
  {
    entity: "lead",
    field: "notes",
    kind: "richtext",
    table: "lead",
    idField: "id",
    column: "notes",
    module: "leads",
    itemPolicy: "moduleOnly",
    labelColumn: "name",
    mentionPath: (id) => `/dashboard/lead/${id}`,
  },
  {
    entity: "quote",
    field: "notes",
    kind: "richtext",
    table: "quote",
    idField: "id",
    column: "notes",
    module: "quotes",
    itemPolicy: "moduleOnly",
    // `number` (es. "PRV-2026-001"), non `title`: Quote.title è opzionale e
    // NON è ciò che la pagina di dettaglio mostra come intestazione — vedi
    // src/app/dashboard/preventivi/[id]/page.tsx, `<h1>{quote.number}</h1>`.
    labelColumn: "number",
    mentionPath: (id) => `/dashboard/preventivi/${id}`,
  },
  {
    entity: "quote",
    field: "terms",
    kind: "richtext",
    table: "quote",
    idField: "id",
    column: "terms",
    module: "quotes",
    itemPolicy: "moduleOnly",
    labelColumn: "number",
    mentionPath: (id) => `/dashboard/preventivi/${id}`,
  },
  {
    entity: "invoice",
    field: "notes",
    kind: "richtext",
    table: "invoice",
    idField: "id",
    column: "notes",
    module: "invoices",
    itemPolicy: "moduleOnly",
    // `number` (es. "FT-2026-001"): stessa scelta di Quote, Invoice non ha
    // affatto un campo `title` — vedi `<h1>{invoice.number}</h1>` in
    // src/app/dashboard/fatture/[id]/page.tsx.
    labelColumn: "number",
    mentionPath: (id) => `/dashboard/fatture/${id}`,
  },
  {
    entity: "communication",
    field: "body",
    kind: "richtext",
    table: "communication",
    idField: "id",
    column: "body",
    module: "communications",
    itemPolicy: "creatorOrManage",
    ownerColumn: "createdById",
    // subject è opzionale (vedi Communication.subject in schema.prisma): la
    // riga di notifica in hooks.ts ricade su un'etichetta generica quando è
    // null, come per Note.title.
    labelColumn: "subject",
    // Comunicazione legata a UN SOLO tra client e lead (mai entrambi, vedi
    // commento su Communication nello schema): niente pagina di dettaglio
    // propria, si apre incorporata nella pagina del cliente o del lead
    // (CommunicationsSection, vedi src/app/dashboard/_components/
    // communications-section.tsx). clientId ha priorità perché è il caso più
    // comune; leadId come fallback per le comunicazioni di un lead non ancora
    // convertito (clientId nullo in quel caso).
    mentionPath: (_id, row) => {
      const clientId = row.clientId as string | null;
      if (clientId) return `/dashboard/clienti/${clientId}`;
      const leadId = row.leadId as string | null;
      if (leadId) return `/dashboard/lead/${leadId}`;
      // Difensivo: per costruzione esattamente uno tra clientId/leadId è
      // valorizzato — questo ramo non dovrebbe essere raggiungibile.
      return "/dashboard/clienti";
    },
    linkExtraColumns: ["clientId", "leadId"],
  },
];

/**
 * Nome del modello in PascalCase, cioè l'`entityType` con cui i service
 * scrivono l'audit (`Client`, `Quote`, ...). Il registro parla in accessor
 * Prisma (`client`, `quote`), e il sidecar scriveva l'audit con quelli: la
 * stessa entità finiva nel registro sotto due nomi diversi e il filtro per
 * entità della pagina audit ne vedeva solo metà.
 */
export function modelNameOf(field: CollabField): string {
  return field.table.charAt(0).toUpperCase() + field.table.slice(1);
}

/**
 * Entità del docName di una nota, per tipo: una nota si apre solo con il
 * documento del suo tipo (il sidecar rifiuta le combinazioni sbagliate, vedi
 * onAuthenticate). Un tipo nuovo che manca qui non si apre affatto.
 */
export const NOTE_DOC_ENTITY: Readonly<Record<string, string>> = {
  TEXT: "note",
  CANVAS: "canvas",
  SHEET: "sheet",
};

function registryKey(entity: string, field?: string): string {
  return field ? `${entity}:${field}` : entity;
}

const REGISTRY_BY_KEY = new Map<string, CollabField>(
  COLLAB_FIELD_REGISTRY.map((f) => [registryKey(f.entity, f.field), f]),
);

/** Id in stile cuid: prefisso lowercase alfanumerico, lunghezza tipica ~25. */
const ID_PATTERN = /^[a-z0-9]{20,40}$/i;

/** Esito del parsing di un docName valido. */
export interface ParsedDoc {
  /** Nome dell'entità (es. "note", "quote"). */
  entityKey: string;
  /** Id dell'entità (validato contro ID_PATTERN). */
  id: string;
  /** Definizione del campo collaborativo risolta dal registro. */
  field: CollabField;
}

/**
 * Costruisce il docName Yjs per un campo collaborativo.
 *
 * `note:<id>` per l'entità a campo singolo, `<entity>:<id>:<field>` altrove.
 * Non valida contro il registro: chi chiama deve passare `field` per ogni
 * entità diversa da "note" (vedi COLLAB_FIELD_REGISTRY).
 */
export function buildDocName(entity: string, id: string, field?: string): string {
  return field ? `${entity}:${id}:${field}` : `${entity}:${id}`;
}

/**
 * Valida e decompone un docName Yjs.
 *
 * Confine di sicurezza: un docName è la "room" a cui il sidecar collega un
 * client websocket. Qualunque stringa non riconducibile esattamente a
 * un'entrata del registro (entità sconosciuta, id malformato, campo
 * sconosciuto, segmenti in eccesso/mancanti) viene rifiutata restituendo
 * `null` — mai un fallback permissivo.
 */
export function parseDocName(name: string): ParsedDoc | null {
  if (!name) return null;
  const parts = name.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;

  const [entity, id, field] = parts;
  if (!entity || !id) return null;
  if (!ID_PATTERN.test(id)) return null;

  const field_ = REGISTRY_BY_KEY.get(registryKey(entity, field));
  if (!field_) return null;

  return { entityKey: entity, id, field: field_ };
}
