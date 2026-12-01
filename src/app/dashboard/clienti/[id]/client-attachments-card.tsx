import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { Paperclip } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import {
  AttachmentBulkMenu,
  AttachmentSection,
} from "../../_components/attachment-section";
import { CLIENT_ATTACHMENTS_OPEN_PICKER } from "./client-attachments-event";
import { AttachmentsUploadButton } from "../../_components/attachments-upload-button";
import { SectionCard } from "../../_components/section-card";

/**
 * Card «Allegati»: file del cliente (upload, anteprima, download, elimina).
 *
 * Nel rail la sezione usa la variante compatta — griglia 3 colonne di
 * riquadri più la dropzone tratteggiata — e cede l'intestazione alla card:
 * titolo e conteggio li dà `SectionCard`, mentre nella sua `action` stanno
 * l'icona di upload (mockup) e il menu «Scarica tutto / Elimina tutto».
 */
export async function ClientAttachmentsCard({
  actor,
  clientId,
  manage,
}: {
  actor: CurrentUser;
  clientId: string;
  manage: boolean;
}) {
  // Modulo spento o senza lettura: niente card (il service negherebbe e romperebbe la pagina).
  if (!canDownloadAttachment(actor, "client")) return null;
  const attachments = await listAttachments(actor, "client", clientId);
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
          {manage ? (
            <AttachmentsUploadButton openPickerEvent={CLIENT_ATTACHMENTS_OPEN_PICKER} />
          ) : null}
          <AttachmentBulkMenu attachments={views} canDelete={manage} />
        </div>
      }
    >
      <AttachmentSection
        variant="compact"
        entityType="client"
        entityId={clientId}
        attachments={views}
        canUpload={manage}
        canDelete={manage}
        maxUploadBytes={MAX_UPLOAD_BYTES}
        openPickerEvent={CLIENT_ATTACHMENTS_OPEN_PICKER}
      />
    </SectionCard>
  );
}
