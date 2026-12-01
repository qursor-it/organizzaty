import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { canReadNotes } from "@/modules/notes/note.permissions";
import { MessageSquare, Paperclip, StickyNote } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { canComment } from "@/modules/comments/comment.permissions";
import { listComments } from "@/modules/comments/comment.service";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { listNotes } from "@/modules/notes/note.service";
import { listUserOptions } from "@/modules/users/user.service";
import {
  AttachmentBulkMenu,
  AttachmentSection,
} from "../../_components/attachment-section";
import { AttachmentsUploadButton } from "../../_components/attachments-upload-button";
import { CommentsSection } from "../../_components/comments-section";
import { SectionCard } from "../../_components/section-card";
import { ClientNotesSection } from "../../clienti/[id]/client-notes-section";
import { PROJECT_ATTACHMENTS_OPEN_PICKER } from "./project-events";

/**
 * Card secondarie della pagina progetto: ognuna fa la propria query e arriva
 * in streaming nel suo `<Suspense>` (v. page.tsx), come nella scheda cliente.
 */

/** Note mostrate in card: tutte quelle del progetto stanno nel modulo Note. */
const MAX_NOTES = 6;

/** Card «Note»: stessa griglia della scheda cliente, con la nota nuova già sul progetto. */
export async function ProjectNotesCard({
  actor,
  projectId,
  clientId,
}: {
  actor: CurrentUser;
  projectId: string;
  clientId: string;
}) {
  // Modulo spento o senza lettura: niente card (il service negherebbe e romperebbe la pagina).
  if (!canReadNotes(actor)) return null;
  const [notes, users, folders] = await Promise.all([
    // La visibilità delle note è già applicata dalla query: `total` conta
    // solo quelle che l'attore può vedere.
    listNotes(actor, { projectId, pageSize: MAX_NOTES }),
    listUserOptions(actor),
    listNoteFolders(actor),
  ]);

  return (
    <SectionCard id="note" title="Note" icon={StickyNote} count={notes.total}>
      <ClientNotesSection
        clientId={clientId}
        projectId={projectId}
        notes={notes.items}
        actorId={actor.id}
        isPrivileged={hasModuleAccess(actor, "notes", "manage")}
        userNames={Object.fromEntries(users.map((u) => [u.id, u.name]))}
        users={users}
        folders={folders}
      />
      {notes.total > notes.items.length ? (
        <p className="mt-2 text-xs text-muted-foreground tabular-nums">
          +{notes.total - notes.items.length} altre note nel modulo Note
        </p>
      ) : null}
    </SectionCard>
  );
}

/** Card «Commenti»: la discussione sul progetto, composer in cima. */
export async function ProjectCommentsCard({
  actor,
  projectId,
  path,
}: {
  actor: CurrentUser;
  projectId: string;
  path: string;
}) {
  const comments = await listComments(actor, { entityType: "project", entityId: projectId });
  return (
    <SectionCard id="commenti" title="Commenti" icon={MessageSquare} count={comments.length}>
      <CommentsSection
        entityType="project"
        entityId={projectId}
        path={path}
        comments={comments}
        currentUserId={actor.id}
        canDeleteAny={hasModuleAccess(actor, "comments", "manage")}
        canComment={canComment(actor)}
      />
    </SectionCard>
  );
}

/** Card «Allegati» del rail, variante compatta come nella scheda cliente. */
export async function ProjectAttachmentsCard({
  actor,
  projectId,
}: {
  actor: CurrentUser;
  projectId: string;
}) {
  // Modulo spento o senza lettura: niente card (il service negherebbe e romperebbe la pagina).
  if (!canDownloadAttachment(actor, "project")) return null;
  const attachments = await listAttachments(actor, "project", projectId);
  const canWrite = hasModuleAccess(actor, "attachments", "write");
  const views = attachments.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: a.fileSize,
  }));

  return (
    <SectionCard
      id="allegati"
      title="Allegati"
      icon={Paperclip}
      count={views.length}
      action={
        <div className="flex items-center gap-0.5">
          {canWrite ? (
            <AttachmentsUploadButton openPickerEvent={PROJECT_ATTACHMENTS_OPEN_PICKER} />
          ) : null}
          <AttachmentBulkMenu attachments={views} canDelete={canWrite} />
        </div>
      }
    >
      <AttachmentSection
        variant="compact"
        entityType="project"
        entityId={projectId}
        attachments={views}
        canUpload={canWrite}
        canDelete={canWrite}
        maxUploadBytes={MAX_UPLOAD_BYTES}
        openPickerEvent={PROJECT_ATTACHMENTS_OPEN_PICKER}
      />
    </SectionCard>
  );
}
