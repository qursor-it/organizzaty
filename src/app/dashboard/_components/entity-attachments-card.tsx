import { Paperclip } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import type { AttachmentEntityType } from "@/modules/attachments/attachment.types";
import { AttachmentBulkMenu, AttachmentSection } from "./attachment-section";
import { AttachmentsUploadButton } from "./attachments-upload-button";
import { SectionCard } from "./section-card";

/**
 * Card «Allegati» del rail delle schede documento (preventivo, fattura): la
 * variante compatta di `AttachmentSection`, con upload e menu in testata come
 * nella pagina progetto. Fa la propria query, così sta dentro un `<Suspense>`.
 *
 * Gli allegati di preventivi e fatture sono economici (`canDownloadAttachment`
 * chiede il livello "manage"): chi non li può leggere non vede la card, invece
 * di far fallire la pagina intera su una lettura negata.
 */
export async function EntityAttachmentsCard({
  actor,
  entityType,
  entityId,
  clientId,
}: {
  actor: CurrentUser;
  entityType: AttachmentEntityType;
  entityId: string;
  clientId?: string;
}) {
  if (!canDownloadAttachment(actor, entityType)) return null;
  const attachments = await listAttachments(actor, entityType, entityId);
  const canWrite = hasModuleAccess(actor, "attachments", "write");
  const views = attachments.map((a) => ({
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    fileSize: a.fileSize,
  }));
  const openPickerEvent = `${entityType}-attachments:open-picker`;

  return (
    <SectionCard
      id="allegati"
      title="Allegati"
      icon={Paperclip}
      count={views.length}
      action={
        <div className="flex items-center gap-0.5">
          {canWrite ? <AttachmentsUploadButton openPickerEvent={openPickerEvent} /> : null}
          <AttachmentBulkMenu attachments={views} canDelete={canWrite} />
        </div>
      }
    >
      <AttachmentSection
        variant="compact"
        entityType={entityType}
        entityId={entityId}
        clientId={clientId}
        attachments={views}
        canUpload={canWrite}
        canDelete={canWrite}
        maxUploadBytes={MAX_UPLOAD_BYTES}
        openPickerEvent={openPickerEvent}
      />
    </SectionCard>
  );
}
