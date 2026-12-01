import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { notFound, redirect } from "next/navigation";
import { FileText, MessageSquare, Paperclip } from "lucide-react";

import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { listCommunications } from "@/modules/communications/communication.service";
import { canManageLeads } from "@/modules/leads/lead.permissions";
import { getLead, listLeadContacts } from "@/modules/leads/lead.service";
import { AttachmentSection } from "../../_components/attachment-section";
import { PageDropZone } from "../../_components/page-drop-zone";
import { CommunicationsSection } from "../../_components/communications-section";
import { ContactsCard } from "../../_components/contacts-card";
import { SectionCard } from "../../_components/section-card";
import { LeadForm } from "../lead-form";
import { addLeadContactAction, removeLeadContactAction } from "../actions";
import { LeadHeader } from "./lead-header";

export default async function LeadDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const lead = await getLead(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!lead) notFound();

  const manage = canManageLeads(actor);
  const canOutreach = hasModuleAccess(actor, "communications", "write");
  const [communications, contacts, attachments] = await Promise.all([
    canOutreach ? listCommunications(actor, { leadId: lead.id }) : Promise.resolve([]),
    listLeadContacts(actor, lead.id),
    canDownloadAttachment(actor, "lead") ? listAttachments(actor, "lead", id) : [],
  ]);

  return (
    <PageDropZone entityType="lead" entityId={id} canUpload={hasModuleAccess(actor, "attachments", "write")}>
    <div className="space-y-4">
      <LeadHeader lead={lead} manage={manage} />

      {/* Due colonne da `lg` in su: colonna principale e rail da 340px,
          nell'ordine del DOM. Sotto `lg` le card tornano una pila unica. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {manage ? (
            <SectionCard
              id="dati"
              title="Dati lead"
              icon={FileText}
              contentClassName="space-y-4"
            >
              {lead.convertedClientId ? (
                <p className="text-sm text-muted-foreground">
                  Lead già convertito in cliente.
                </p>
              ) : null}
              <LeadForm mode="edit" lead={lead} />
            </SectionCard>
          ) : null}

          {canOutreach ? (
            <SectionCard
              id="outreach"
              title="Outreach"
              icon={MessageSquare}
              count={communications.length}
              contentClassName="space-y-4"
            >
              <p className="text-sm text-muted-foreground">
                Chiamate ed email verso questo lead: quando, chi e cosa è stato detto.
              </p>
              <CommunicationsSection
                leadId={lead.id}
                path={`/dashboard/lead/${lead.id}`}
                communications={communications}
                currentUserId={actor.id}
                canDeleteAny={hasModuleAccess(actor, "communications", "manage")}
                defaultDirection="outbound"
                showDuration={false}
              />
            </SectionCard>
          ) : null}
        </div>

        <div className="space-y-4">
          {manage ? (
            <ContactsCard
              ownerField="leadId"
              ownerId={lead.id}
              contacts={contacts}
              manage={manage}
              addAction={addLeadContactAction}
              removeAction={removeLeadContactAction.bind(null, lead.id)}
              dialogDescription="Referente di questo lead: solo il nome è obbligatorio."
              emptyHint="I referenti di questo lead compariranno qui."
              intro="Verranno portati automaticamente sul cliente alla conversione."
            />
          ) : null}

          <SectionCard
            id="allegati"
            title="Allegati"
            icon={Paperclip}
            count={attachments.length}
          >
            <AttachmentSection
              variant="compact"
              entityType="lead"
              entityId={id}
              attachments={attachments.map((a) => ({
                id: a.id,
                fileName: a.fileName,
                mimeType: a.mimeType,
                fileSize: a.fileSize,
              }))}
              canUpload={hasModuleAccess(actor, "attachments", "write")}
              canDelete={hasModuleAccess(actor, "attachments", "write")}
              maxUploadBytes={MAX_UPLOAD_BYTES}
            />
          </SectionCard>
        </div>
      </div>
    </div>
    </PageDropZone>
  );
}
