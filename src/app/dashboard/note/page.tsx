import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, FileText, PenTool, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { listDeletedNotes } from "@/modules/notes/note.service";
import type { NoteData } from "@/modules/notes/note.types";
import { displayUserName } from "@/lib/user-name";
import { resolveUserNames } from "@/modules/users/user.service";
import { restoreNoteAction } from "./actions";
import { EmptyTrashButton } from "./empty-trash-button";
import { loadNoteBoard, NOTE_BOARD_PAGE_SIZE } from "./load-note-board";
import { NoteBoard } from "./note-board";
import { canEditNoteClient, contentPreview } from "./note-utils";
import { PaginationNav } from "../_components/pagination-nav";
import { ToastForm } from "../_components/toast-form";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

export default async function NotePage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    trash?: string;
    folder?: string;
    view?: string;
    client?: string;
    note?: string;
    sort?: string;
    q?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;

  // Vecchio deep-link `?note=<id>`: la nota ora si apre sulla rotta dedicata
  // (editor a tutto schermo, Fase 3) — qui reindirizza soltanto, il gate di
  // visibilità vive in quella rotta.
  if (sp.note) redirect(`/dashboard/note/${sp.note}`);

  const privileged = hasModuleAccess(actor, "notes", "manage");

  if (sp.trash) {
    const deleted = await listDeletedNotes(actor, { pageSize: 50, page: sp.page });
    const userNames = Object.fromEntries(
      await resolveUserNames(deleted.items.map((n) => n.authorId)),
    );
    const canRestore = (n: NoteData) => canEditNoteClient(n, actor.id, privileged);

    return (
      <div className="space-y-6">
        <PageHeader
          title="Cestino"
          description={`${deleted.total} note eliminate.`}
          actions={
            <>
              <Button variant="outline" asChild>
                <Link href="/dashboard/note">
                  <ArrowLeft aria-hidden />
                  Torna alle note
                </Link>
              </Button>
              {deleted.total > 0 ? <EmptyTrashButton /> : null}
            </>
          }
        />

        {deleted.items.length === 0 ? (
          <EmptyState
            title="Il cestino è vuoto"
            hint="Le note eliminate restano qui finché non svuoti il cestino."
            size="default"
          />
        ) : (
          <div className="space-y-2">
            {deleted.items.map((n) => (
              <div
                key={n.id}
                className="flex items-center gap-3 rounded-lg border bg-card p-3"
              >
                {n.type === "CANVAS" ? (
                  <PenTool className="size-4 shrink-0 text-muted-foreground" />
                ) : n.type === "SHEET" ? (
                  <Table2 className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-sm font-medium">
                    {n.title ?? "Nota senza titolo"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {n.type === "CANVAS" ? "Canvas" : n.type === "SHEET" ? "Foglio" : contentPreview(n.content, 120)}
                  </p>
                  <p className="text-xs text-muted-foreground/70">
                    Eliminata il{" "}
                    {n.deletedAt
                      ? new Date(n.deletedAt).toLocaleDateString("it-IT", {
                          day: "2-digit",
                          month: "long",
                          year: "numeric",
                        })
                      : "—"}
                    {` · ${displayUserName(userNames[n.authorId])}`}
                  </p>
                </div>
                {canRestore(n) ? (
                  <ToastForm action={restoreNoteAction} success="Nota ripristinata">
                    <input type="hidden" name="id" value={n.id} />
                    <Button type="submit" variant="outline" size="sm">
                      Ripristina
                    </Button>
                  </ToastForm>
                ) : null}
              </div>
            ))}
          </div>
        )}

        <PaginationNav
          page={deleted.page}
          pageSize={deleted.pageSize}
          total={deleted.total}
          itemsLabel="note"
          params={{ trash: "1" }}
        />
      </div>
    );
  }

  const data = await loadNoteBoard(actor, "NOTE", sp);

  return (
    <div
      data-full-width
      className="flex flex-col gap-0 md:h-[calc(100dvh-6rem)] md:min-h-0"
    >
      <NoteBoard
        location={data.location}
        allFolders={data.allFolders}
        clientTiles={data.clients}
        allClients={data.clients}
        initialNotes={data.notes}
        clientNameById={data.clientNameById}
        userNames={data.userNames}
        users={data.users}
        actorId={actor.id}
        isPrivileged={privileged}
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
