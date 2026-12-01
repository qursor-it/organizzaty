import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { displayUserName } from "@/lib/user-name";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAppError, NotFoundError, PermissionDeniedError } from "@/lib/errors";
import { idSchema } from "@/lib/validation";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { getInvoice } from "@/modules/invoices/invoice.service";
import { getLead } from "@/modules/leads/lead.service";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { canEditNote } from "@/modules/notes/note.permissions";
import { getNote, listNoteTaskIds } from "@/modules/notes/note.service";
import { getProject, listProjectOptions } from "@/modules/projects/project.service";
import { getQuote } from "@/modules/quotes/quote.service";
import { getTask } from "@/modules/tasks/task.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { PageDropZone } from "../../_components/page-drop-zone";
import { NoteCanvasPage } from "./note-canvas-page";
import { NoteSheetPage } from "./note-sheet-page";
import { NoteEditorPage } from "./note-editor-page";
import type { NoteLinkView } from "./note-editor-types";

/** Un collegamento non risolvibile (permesso mancante, entità cancellata) è
 * un esito normale qui: la riga viene semplicemente omessa dai Collegamenti,
 * non propagata come errore della pagina. */
async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    if (isAppError(error)) return null;
    throw error;
  }
}

export default async function NoteEditorRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id: rawId } = await params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) notFound();
  const id = parsedId.data;

  const note = await getNote(actor, id).catch((error) => {
    // PermissionDeniedError (es. modulo note non abilitato per l'attore) va
    // trattato come NotFound qui: la rotta non deve rivelare se l'id esiste,
    // né far crashare la pagina con un errore non gestito.
    if (error instanceof NotFoundError || error instanceof PermissionDeniedError) return null;
    throw error;
  });
  if (!note) notFound();

  const [folders, clients, projectOptions, users, taskIds, noteAttachments] = await Promise.all([
    // L'albero della sezione della nota: una voce KB si sposta solo tra
    // cartelle KB (e il suo percorso si risolve solo lì).
    listNoteFolders(actor, note.kind),
    listClientOptions(actor),
    canReadProjects(actor) ? listProjectOptions(actor) : [],
    listUserOptions(actor),
    listNoteTaskIds(actor, note.id),
    canDownloadAttachment(actor, "note") ? listAttachments(actor, "note", note.id) : [],
  ]);

  const taskLinks = (
    await Promise.all(
      taskIds.map(
        (taskId): Promise<NoteLinkView | null> =>
          safe(() => getTask(actor, taskId)).then((t) =>
            t
              ? {
                  type: "task",
                  label: t.title,
                  href: `/dashboard/task/${t.code ?? t.id}`,
                }
              : null,
          ),
      ),
    )
  ).filter((link): link is NoteLinkView => link !== null);

  const links = (
    await Promise.all<NoteLinkView | null>([
      note.projectId
        ? safe(() => getProject(actor, note.projectId!)).then((p) =>
            p
              ? ({ type: "project", label: p.name, href: `/dashboard/progetti/${p.id}` } satisfies NoteLinkView)
              : null,
          )
        : Promise.resolve(null),
      note.leadId
        ? safe(() => getLead(actor, note.leadId!)).then((l) =>
            l ? ({ type: "lead", label: l.name, href: `/dashboard/lead/${l.id}` } satisfies NoteLinkView) : null,
          )
        : Promise.resolve(null),
      note.quoteId
        ? safe(() => getQuote(actor, note.quoteId!)).then((q) =>
            q
              ? ({ type: "quote", label: q.number, href: `/dashboard/preventivi/${q.id}` } satisfies NoteLinkView)
              : null,
          )
        : Promise.resolve(null),
      note.invoiceId
        ? safe(() => getInvoice(actor, note.invoiceId!)).then((inv) =>
            inv
              ? ({
                  type: "invoice",
                  label: inv.number,
                  href: `/dashboard/fatture/${inv.id}`,
                } satisfies NoteLinkView)
              : null,
          )
        : Promise.resolve(null),
    ])
  ).filter((link): link is NoteLinkView => link !== null);
  links.push(...taskLinks);

  const canEdit = canEditNote(actor, note);
  const isAuthor = note.authorId === actor.id;
  const authorName = note.authorId
    ? displayUserName((await resolveUserNames([note.authorId])).get(note.authorId))
    : undefined;
  const clientName = note.clientId ? clients.find((c) => c.id === note.clientId)?.name : undefined;

  const sharedProps = {
    note,
    folders,
    clients,
    projects: projectOptions,
    users,
    links,
    attachments: noteAttachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
    })),
    maxUploadBytes: MAX_UPLOAD_BYTES,
    canEdit,
    isAuthor,
    authorName,
    clientName,
    actorId: actor.id,
  };

  return (
    <PageDropZone entityType="note" entityId={note.id} clientId={note.clientId ?? undefined} canUpload={canEdit}>
      {note.type === "CANVAS" ? (
        <NoteCanvasPage {...sharedProps} />
      ) : note.type === "SHEET" ? (
        <NoteSheetPage {...sharedProps} />
      ) : (
        <NoteEditorPage {...sharedProps} />
      )}
    </PageDropZone>
  );
}
