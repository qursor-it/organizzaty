import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import {
  loadNoteBoard,
  NOTE_BOARD_PAGE_SIZE,
  type NoteBoardSearchParams,
} from "../note/load-note-board";
import { NoteBoard } from "../note/note-board";

/**
 * Board della Knowledge Base: la stessa board delle note (`NoteBoard`), qui con
 * `kind="KNOWLEDGE"` — albero laterale con le cartelle KB (separate da quelle
 * Note), clienti e ricerca; stessi query param (`?folder=`, `?client=`,
 * `?view=clients`, `?sort=`, `?q=`). Il cestino è condiviso e vive nella
 * pagina Note.
 *
 * Nessun gate di permesso qui, come nella pagina Note: i service (`listNotes`)
 * alzano `PermissionDeniedError` a chi non ha il modulo notes — la voce di
 * sidebar resta visibile e la pagina mostra l'errore.
 */
export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<NoteBoardSearchParams>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const data = await loadNoteBoard(actor, "KNOWLEDGE", await searchParams);

  return (
    <div
      data-full-width
      className="flex flex-col gap-0 md:h-[calc(100dvh-6rem)] md:min-h-0"
    >
      <NoteBoard
        kind="KNOWLEDGE"
        basePath="/dashboard/knowledge"
        location={data.location}
        allFolders={data.allFolders}
        clientTiles={data.clients}
        allClients={data.clients}
        initialNotes={data.notes}
        clientNameById={data.clientNameById}
        userNames={data.userNames}
        users={data.users}
        actorId={actor.id}
        isPrivileged={hasModuleAccess(actor, "notes", "manage")}
        sort={data.sort}
        q={data.q}
        folderCounts={data.folderCounts}
        clientCounts={data.clientCounts}
        totalNotes={data.totalNotes}
        trashCount={data.trashCount}
        notesTotal={data.notesTotal}
        notesPage={data.notesPage}
        notesPageSize={NOTE_BOARD_PAGE_SIZE}
      />
    </div>
  );
}
