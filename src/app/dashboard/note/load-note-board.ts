import { notFound } from "next/navigation";
import type { AuthUser } from "@/lib/permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import {
  getNoteCountsByClient,
  getNoteCountsByFolder,
  listDeletedNotes,
  listFolderNotes,
  listNotes,
} from "@/modules/notes/note.service";
import { noteSortSchema } from "@/modules/notes/note.schema";
import type { NoteData, NoteKind, NoteSort } from "@/modules/notes/note.types";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import type { BoardLocation } from "./note-location";

/** Pagina delle viste aggregate (Tutte le note/voci, cliente). */
export const NOTE_BOARD_PAGE_SIZE = 100;

/** Query param della board (`?folder=`, `?view=`, `?client=`, `?sort=`, `?q=`, `?page=`). */
export interface NoteBoardSearchParams {
  page?: string;
  folder?: string;
  view?: string;
  client?: string;
  sort?: string;
  q?: string;
}

export interface NoteBoardData {
  location: BoardLocation;
  allFolders: NoteFolderData[];
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  userNames: Record<string, string>;
  clientNameById: Record<string, string>;
  folderCounts: Record<string, number>;
  clientCounts: Record<string, number>;
  totalNotes: number;
  trashCount: number;
  notes: NoteData[];
  notesTotal: number;
  notesPage: number;
  sort: NoteSort;
  q: string;
}

/**
 * Dati della board per una sezione (board Note o Knowledge Base): albero
 * cartelle della sezione, conteggi, e le note della vista scelta dai query
 * param. Condiviso dalle due pagine così la navigazione (cartella, cliente,
 * tutti) resta identica; il cestino, unico per le due sezioni, resta alla
 * pagina Note.
 *
 * Nessun gate di permesso qui: i service (`listNotes` & co.) alzano
 * `PermissionDeniedError` a chi non ha il modulo notes.
 */
export async function loadNoteBoard(
  actor: AuthUser,
  kind: NoteKind,
  sp: NoteBoardSearchParams,
): Promise<NoteBoardData> {
  const sortResult = noteSortSchema.safeParse(sp.sort);
  const sort = sortResult.success ? sortResult.data : "updated";
  const q = sp.q?.trim() ?? "";

  const [allFolders, clients, users, folderCounts, clientCounts, trashCount] = await Promise.all([
    listNoteFolders(actor, kind),
    listClientOptions(actor),
    listUserOptions(actor),
    getNoteCountsByFolder(actor, kind),
    getNoteCountsByClient(actor, kind),
    listDeletedNotes(actor, { pageSize: 1 }).then((r) => r.total),
  ]);
  const clientNameById = Object.fromEntries(clients.map((c) => [c.id, c.name]));
  const totalNotes =
    Object.values(folderCounts).reduce((a, b) => a + b, 0) +
    Object.values(clientCounts).reduce((a, b) => a + b, 0);

  let location: BoardLocation;
  let notes: NoteData[] = [];
  // Paginazione: significativa solo per le viste aggregate (Tutte le
  // note/cliente, che passano da `listNotes` e ne rispettano il `page`);
  // la cartella resta "un livello alla volta" (v. listFolderNotes), non pagina.
  let notesTotal = 0;
  let notesPage = 1;

  if (sp.client) {
    const clientId = sp.client;
    location = { type: "client", clientId, clientName: clientNameById[clientId] ?? "—" };
    const result = await listNotes(actor, {
      kind,
      clientId,
      sort,
      q,
      page: sp.page,
      pageSize: NOTE_BOARD_PAGE_SIZE,
    });
    notes = result.items;
    notesTotal = result.total;
    notesPage = result.page;
  } else if (sp.view === "clients") {
    location = { type: "clients-index" };
  } else if (sp.view === "recent" && kind === "NOTE") {
    // Cronologia locale non distinta per sezione (v. recent-notes.tsx): solo board Note.
    location = { type: "recent" };
  } else if (sp.folder) {
    const folderId = sp.folder;
    // `allFolders` è già filtrato alle cartelle EFFETTIVAMENTE visibili (catena
    // di antenati inclusa) della sezione: una cartella non presente qui non è
    // visibile all'attore, o è dell'altra board → NotFound, per non rivelarne
    // l'esistenza.
    if (!allFolders.some((f) => f.id === folderId)) notFound();
    location = { type: "folder", folderId };
    notes = await listFolderNotes(actor, folderId, { kind, sort, q });
    notesTotal = notes.length;
  } else {
    location = { type: "all" };
    const result = await listNotes(actor, {
      kind,
      sort,
      q,
      page: sp.page,
      pageSize: NOTE_BOARD_PAGE_SIZE,
    });
    notes = result.items;
    notesTotal = result.total;
    notesPage = result.page;
  }

  // Autori delle note: tutti i membri, attivi o no (la card dice "Ex membro" per gli altri).
  const userNames = Object.fromEntries(await resolveUserNames(notes.map((n) => n.authorId)));

  return {
    location,
    allFolders,
    clients,
    users,
    userNames,
    clientNameById,
    folderCounts,
    clientCounts,
    totalNotes,
    trashCount,
    notes,
    notesTotal,
    notesPage,
    sort,
    q,
  };
}
