import { notFound, redirect } from "next/navigation";
import { FileText, MessageSquareText, Paperclip } from "lucide-react";

import { getCurrentUser } from "@/lib/auth";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import { hasModuleAccess } from "@/lib/permissions";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { canManageCalendar } from "@/modules/calendar/calendar.permissions";
import { canManageCandidates, canWriteCandidates } from "@/modules/candidates/candidate.permissions";
import { candidateFullName, getCandidate, listInterviews } from "@/modules/candidates/candidate.service";
import { canComment, canReadComments } from "@/modules/comments/comment.permissions";
import { listComments } from "@/modules/comments/comment.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { AttachmentSection } from "../../_components/attachment-section";
import { CommentsSection } from "../../_components/comments-section";
import { PageDropZone } from "../../_components/page-drop-zone";
import { SectionCard } from "../../_components/section-card";
import { CandidateForm } from "./candidate-form";
import { CandidateHeader } from "./candidate-header";
import { InterviewsCard } from "./interviews-card";

export default async function CandidatoDettaglioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const { id } = await params;
  const candidate = await getCandidate(actor, id).catch((e) => {
    // Anche il permesso negato finisce qui come 404: chi non ha il modulo
    // non deve sapere che il candidato esiste.
    if (e instanceof NotFoundError || e instanceof PermissionDeniedError) return null;
    throw e;
  });
  if (!candidate) notFound();

  const canWrite = canWriteCandidates(actor);
  const canManage = canManageCandidates(actor);
  const canSeeComments = canReadComments(actor);
  const canSeeAttachments = hasModuleAccess(actor, "attachments", "read");
  const canUpload = canWrite && hasModuleAccess(actor, "attachments", "write");
  const path = `/dashboard/colloqui/${id}`;

  const [interviews, users, comments, attachments] = await Promise.all([
    listInterviews(actor, id),
    listUserOptions(actor),
    canSeeComments ? listComments(actor, { entityType: "candidate", entityId: id }) : Promise.resolve([]),
    canSeeAttachments ? listAttachments(actor, "candidate", id) : Promise.resolve([]),
  ]);
  // Chi ha votato o conduce un colloquio puo' non essere piu' membro: i nomi si
  // risolvono per id (attivi o no) e chi manca si mostra come "Ex membro".
  const userNames = await resolveUserNames([
    ...new Set(interviews.flatMap((i) => [...i.interviewerIds, ...i.ratings.map((r) => r.userId)])),
  ]);
  const name = candidateFullName(candidate);

  return (
    <PageDropZone entityType="candidate" entityId={id} canUpload={canUpload}>
      <div className="space-y-4">
        <CandidateHeader candidate={candidate} name={name} canWrite={canWrite} canManage={canManage} />

        {/* Due colonne da `lg` in su, come la scheda lead: colloqui a sinistra, il resto nel rail. */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <InterviewsCard
              candidateId={id}
              interviews={interviews}
              users={users.map((u) => ({ id: u.id, name: u.name }))}
              userNames={Object.fromEntries(userNames)}
              canWrite={canWrite}
              canManage={canManage}
              canUseCalendar={canManageCalendar(actor)}
            />

            {canSeeComments ? (
              <SectionCard
                id="note"
                title="Note dei colleghi"
                icon={MessageSquareText}
                count={comments.length}
                contentClassName="space-y-4"
              >
                <CommentsSection
                  entityType="candidate"
                  entityId={id}
                  path={path}
                  comments={comments}
                  currentUserId={actor.id}
                  canDeleteAny={hasModuleAccess(actor, "comments", "manage")}
                  canComment={canComment(actor)}
                />
              </SectionCard>
            ) : null}
          </div>

          <div className="space-y-4">
            <SectionCard id="dati" title="Dati candidato" icon={FileText} contentClassName="space-y-4">
              {canWrite ? (
                <CandidateForm candidate={candidate} />
              ) : (
                <dl className="space-y-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Origine</dt>
                    <dd>{candidate.source ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Note</dt>
                    <dd className="whitespace-pre-wrap">{candidate.notes ?? "—"}</dd>
                  </div>
                </dl>
              )}
            </SectionCard>

            {canSeeAttachments ? (
              <SectionCard id="allegati" title="CV e allegati" icon={Paperclip} count={attachments.length}>
                <AttachmentSection
                  variant="compact"
                  entityType="candidate"
                  entityId={id}
                  attachments={attachments.map((a) => ({
                    id: a.id,
                    fileName: a.fileName,
                    mimeType: a.mimeType,
                    fileSize: a.fileSize,
                  }))}
                  canUpload={canUpload}
                  canDelete={canUpload}
                  maxUploadBytes={MAX_UPLOAD_BYTES}
                />
              </SectionCard>
            ) : null}
          </div>
        </div>
      </div>
    </PageDropZone>
  );
}
