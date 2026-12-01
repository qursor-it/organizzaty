import { canReadProjects } from "@/modules/projects/project.permissions";
import { cookies } from "next/headers";
import type { AuthUser } from "@/lib/permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import {
  listArchivedTasks,
  listBoardTasks,
  listPersonalArchivedTasks,
  listPersonalBoardTasks,
} from "@/modules/tasks/task.service";
import { loadTaskQuickEditPayload } from "@/modules/tasks/task-quick-edit";
import { listUserOptions } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { lastWorkspaceCookie } from "./last-workspace";

/** Query string condivisa dalle due board (team e personale). */
export interface KanbanSearchParams {
  workspace?: string;
  task?: string;
  view?: string;
  /** Filtro progetto (dal link "Apri in kanban" della pagina progetto). */
  project?: string;
}

export type KanbanView = "board" | "archive";

/**
 * Filtro progetto da `?project=`: una stringa non vuota resta il filtro,
 * qualunque altro caso (assente, vuota) va ignorato — niente board vuota per
 * un valore inservibile, come già per `?workspace=` in `loadKanbanShell`.
 */
export function resolveProjectFilter(project?: string): string | null {
  return typeof project === "string" && project.trim() !== "" ? project : null;
}

/**
 * Caricamento dati delle pagine kanban (team e personale), diviso in due:
 *
 *  - `loadKanbanShell` — una sola query leggera (i workspace) più la scelta di
 *    quale mostrare. È ciò che serve per disegnare barra dei workspace e tab,
 *    quindi la pagina può mandarlo al browser subito.
 *  - `loadKanbanPane`  — tutto il resto (task, colonne, archivio, liste per i
 *    filtri). Vive dentro un `Suspense`, così mentre gira l'utente vede già lo
 *    scheletro del pannello invece di una pagina ferma.
 *
 * Prima erano un'unica funzione attesa in blocco: fino all'ultima query la
 * pagina non mandava un byte, e passare da Board ad Archivio sembrava non
 * fare nulla per qualche centinaio di millisecondo (secondi su una board
 * piena). La divisione costa la parallelizzazione fra la lista workspace e il
 * caricamento della board — una query da pochi millisecondi — e in cambio
 * rende il cambio di vista immediato.
 */
export async function loadKanbanShell(
  actor: AuthUser,
  sp: KanbanSearchParams,
  { personal }: { personal: boolean },
) {
  const view: KanbanView = sp.view === "archive" ? "archive" : "board";
  // Senza `?workspace=` vale l'ultimo aperto: si sceglie qui, prima di
  // caricare, così la prima risposta è già quella giusta.
  const remembered = (await cookies()).get(lastWorkspaceCookie(personal))?.value;
  const requestedId = sp.workspace ?? remembered ?? null;

  const workspaces = await listWorkspaces(actor, personal);

  // Un `?workspace=` non valido (spazio eliminato, link vecchio, id dell'altra
  // board) NON deve rompere la pagina: non c'è un error boundary su queste
  // rotte e l'utente vedrebbe un 500. Si ricade sul primo disponibile.
  const requestedIsValid = !!requestedId && workspaces.some((w) => w.id === requestedId);
  const selectedId = requestedIsValid ? requestedId : (workspaces[0]?.id ?? null);

  return {
    view,
    workspaces,
    selectedId,
    selectedWs: workspaces.find((w) => w.id === selectedId),
  };
}

/**
 * Dati del pannello per il workspace e la vista scelti.
 *
 * Ogni vista carica solo ciò che disegna: l'archivio è un elenco di righe in
 * sola lettura, non gli servono clienti, utenti e progetti — che alimentano
 * soltanto i filtri e i menu della board. Erano tre query per tabella intera
 * pagate a ogni passaggio all'archivio senza che una riga cambiasse.
 */
export async function loadKanbanPane(
  actor: AuthUser,
  {
    view,
    workspaceId,
    taskId,
    personal,
  }: {
    view: KanbanView;
    workspaceId: string;
    taskId?: string;
    personal: boolean;
  },
) {
  const vuote: [] = [];

  // Un errore qui NON deve diventare un 500: su queste rotte non c'è un error
  // boundary e l'utente si troverebbe la pagina intera al posto di una board
  // vuota. Si registra e si mostra il pannello vuoto, come faceva il
  // caricamento unico prima della divisione shell/pannello.
  const [board, columns, archived, clients, users, projects, quickEdit] =
    await Promise.all([
      view === "board"
        ? personal
          ? listPersonalBoardTasks(actor, workspaceId)
          : listBoardTasks(actor, workspaceId)
        : Promise.resolve(vuote),
      view === "board" ? listColumns(workspaceId) : Promise.resolve(vuote),
      view === "archive"
        ? personal
          ? listPersonalArchivedTasks(actor, workspaceId)
          : listArchivedTasks(actor, workspaceId)
        : Promise.resolve(vuote),
      view === "board" ? listClientOptions(actor) : Promise.resolve(vuote),
      view === "board" ? listUserOptions(actor) : Promise.resolve(vuote),
      view === "board" && canReadProjects(actor) ? listProjectOptions(actor) : Promise.resolve(vuote),
      // Già "null in caso di errore" al suo interno: nessun catch necessario.
      taskId ? loadTaskQuickEditPayload(actor, taskId) : Promise.resolve(null),
    ]).catch((error: unknown) => {
      console.error(`[kanban] caricamento del pannello ${workspaceId} fallito:`, error);
      return [vuote, vuote, vuote, vuote, vuote, vuote, null] as const;
    });

  return {
    columns,
    archived,
    clients,
    users,
    projects,
    quickEdit,
    /** Task della board serializzati per il client component. */
    tasks: board.map((t) => ({
      ...t,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      statusChangedAt: t.statusChangedAt.toISOString(),
    })),
  };
}
