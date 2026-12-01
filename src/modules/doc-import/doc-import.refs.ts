import { ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import type { KanbanColumnData } from "@/modules/kanban-columns/kanban-column.types";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import { listProjectOptions } from "@/modules/projects/project.service";
import { listUserOptions } from "@/modules/users/user.service";
import type { UserCalendarOption } from "@/modules/users/user.types";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import type { WorkspaceData } from "@/modules/workspaces/workspace.types";

/**
 * Risoluzione dei riferimenti testuali del documento (workspace, colonna,
 * cliente, progetto, assegnatario) verso le entità di HUB.
 *
 * Tutto passa dai service esistenti: i permessi dell'attore valgono anche qui,
 * e un service account senza `clients:read` semplicemente non risolve i
 * clientRef. Nessuna query Prisma in questo file.
 *
 * Risoluzione in cascata e **mai fuzzy**: (1) id cuid, (2) codice naturale
 * (chiave del workspace, email), (3) nome esatto case-insensitive. Zero match
 * e più di un match sono entrambi errori: nessuno dei due si risolve
 * indovinando. I messaggi elencano i candidati perché devono insegnare la
 * mossa dopo — il chiamante è un modello, non un umano che apre una dropdown.
 */

/** Id in stile cuid (stesso pattern di src/lib/collab/registry.ts). */
const ID_PATTERN = /^[a-z0-9]{20,40}$/i;

/** Quanti candidati elencare nel messaggio d'errore prima di troncare. */
const MAX_CANDIDATES = 5;

interface RefLookup<T> {
  /** Etichetta del tipo nel messaggio: "Workspace", "Cliente", … */
  label: string;
  /** Participio concordato: "non trovato" / "non trovata". */
  notFound: string;
  /** Come si scrive un riferimento valido, oltre all'id. */
  hint: string;
  idOf: (item: T) => string;
  nameOf: (item: T) => string;
  /**
   * Livelli di match dopo l'id, in ordine di priorità: ogni livello estrae la
   * chiave naturale da confrontare (null/undefined = livello non applicabile
   * a quell'elemento).
   */
  levels: ((item: T) => string | null | undefined)[];
}

function formatCandidates(labels: string[]): string {
  if (labels.length === 0) return "nessuno";
  const shown = labels.slice(0, MAX_CANDIDATES).join(", ");
  const rest = labels.length - MAX_CANDIDATES;
  return rest > 0 ? `${shown} (+${rest})` : shown;
}

function resolveRef<T>(ref: string, items: T[], lookup: RefLookup<T>): T {
  const needle = ref.trim();

  if (ID_PATTERN.test(needle)) {
    const byId = items.find((item) => lookup.idOf(item) === needle);
    if (byId) return byId;
    // Niente return anticipato: 20-40 caratteri alfanumerici possono anche
    // essere un nome legittimo ("ProgettoRebrandQursor"), quindi si prosegue
    // con i livelli naturali; se nemmeno quelli matchano, l'errore elenca i
    // candidati come per qualsiasi altro ref.
  }

  const lowered = needle.toLowerCase();
  for (const level of lookup.levels) {
    const matches = items.filter((item) => {
      const value = level(item);
      return typeof value === "string" && value.toLowerCase() === lowered;
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      // Più corrispondenze: mai scegliere. `KanbanWorkspace.key` non è @unique,
      // due workspace "HUB" sono possibili.
      const detail = matches
        .map((item) => `${lookup.nameOf(item)} (id ${lookup.idOf(item)})`)
        .join(", ");
      throw new ValidationError(
        `${lookup.label} "${needle}": più corrispondenze — ${detail}. Indica l'id per scegliere.`,
        { ref: needle, candidates: matches.map((item) => lookup.idOf(item)) },
      );
    }
  }

  throw new ValidationError(
    `${lookup.label} "${needle}" ${lookup.notFound}. Disponibili: ${formatCandidates(
      items.map((item) => lookup.nameOf(item)),
    )}. Usa l'id, ${lookup.hint}.`,
    { ref: needle, candidates: items.slice(0, MAX_CANDIDATES).map((item) => lookup.nameOf(item)) },
  );
}

/**
 * Board di destinazione dell'import. Solo i workspace condivisi
 * (`isPrivate: false`): le board private sono lo spazio personale di qualcuno,
 * un import da documento non ci deve poter atterrare.
 */
export async function resolveWorkspaceRef(
  actor: AuthUser,
  ref: string,
): Promise<WorkspaceData> {
  const workspaces = await listWorkspaces(actor, false);
  return resolveRef(ref, workspaces, {
    label: "Workspace",
    notFound: "non trovato",
    hint: "la chiave (es. \"HUB\") o il nome esatto",
    idOf: (w) => w.id,
    nameOf: (w) => (w.key ? `${w.name} [${w.key}]` : w.name),
    levels: [(w) => w.key, (w) => w.name],
  });
}

/**
 * Colonna kanban di destinazione (solo alla creazione di un task).
 * Non prende l'attore: `listColumns` non lo richiede, e il workspace è già
 * stato risolto con i permessi dell'attore da `resolveWorkspaceRef`.
 */
export async function resolveColumnRef(
  workspaceId: string,
  ref: string,
): Promise<KanbanColumnData> {
  const columns = await listColumns(workspaceId);
  return resolveRef(ref, columns, {
    label: "Colonna",
    notFound: "non trovata",
    hint: "il nome esatto della colonna",
    idOf: (c) => c.id,
    nameOf: (c) => c.name,
    levels: [(c) => c.name],
  });
}

export async function resolveClientRef(
  actor: AuthUser,
  ref: string,
): Promise<{ id: string; name: string }> {
  const clients = await listClientOptions(actor);
  return resolveRef(ref, clients, {
    label: "Cliente",
    notFound: "non trovato",
    hint: "il nome esatto",
    idOf: (c) => c.id,
    nameOf: (c) => c.name,
    levels: [(c) => c.name],
  });
}

/**
 * Progetto. Ritorna anche il `clientId`, che serve al chiamante per la
 * coerenza progetto-cliente controllata da `createTask`/`updateTask`.
 */
export async function resolveProjectRef(
  actor: AuthUser,
  ref: string,
): Promise<{ id: string; name: string; clientId: string }> {
  const projects = await listProjectOptions(actor);
  return resolveRef(ref, projects, {
    label: "Progetto",
    notFound: "non trovato",
    hint: "il nome esatto",
    idOf: (p) => p.id,
    nameOf: (p) => p.name,
    levels: [(p) => p.name],
  });
}

/**
 * Cartella della board Note (solo alla creazione della nota: updateNoteSchema
 * non espone folderId).
 *
 * `listNoteFolders` applica già la visibilità effettiva, catena di antenati
 * inclusa: una cartella privata di qualcun altro semplicemente non compare, e
 * il ref "non si risolve" invece di atterrare in uno spazio non proprio —
 * stessa dottrina dei workspace privati esclusi da resolveWorkspaceRef.
 */
export async function resolveFolderRef(
  actor: AuthUser,
  ref: string,
): Promise<NoteFolderData> {
  const folders = await listNoteFolders(actor);
  return resolveRef(ref, folders, {
    label: "Cartella",
    notFound: "non trovata",
    hint: "il nome esatto della cartella",
    idOf: (f) => f.id,
    nameOf: (f) => f.name,
    levels: [(f) => f.name],
  });
}

/**
 * Assegnatario: id oppure nome esatto, niente livello email.
 *
 * L'unica lista utenti leggibile da un service account è `listUserOptions`
 * (richiede solo un account attivo, mentre `listUsers` vuole `users:read`), e
 * NON espone `User.email` — espone la mail Google Calendar del profilo, che è
 * un'email di configurazione (spesso assente, non necessariamente della
 * persona): matcharla sarebbe il "quasi giusto" che la regola mai-fuzzy vieta.
 * Il nome esatto più l'errore che elenca i candidati bastano — e il modello
 * può sempre leggere la lista utenti dai tool prima di scegliere.
 */
export async function resolveAssigneeRef(
  actor: AuthUser,
  ref: string,
): Promise<UserCalendarOption> {
  const users = await listUserOptions(actor);
  return resolveRef(ref, users, {
    label: "Utente",
    notFound: "non trovato",
    hint: "il nome esatto",
    idOf: (u) => u.id,
    nameOf: (u) => u.name,
    levels: [(u) => u.name],
  });
}
