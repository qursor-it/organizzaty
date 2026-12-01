import { ExternalLink, Mail, Phone } from "lucide-react";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import type { CandidateData } from "@/modules/candidates/candidate.types";
import { ConfirmDeleteButton } from "../../_components/confirm-delete-button";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import { changeCandidateStatusAction, deleteCandidateAction } from "../actions";

export function CandidateHeader({
  candidate,
  name,
  canWrite,
  canManage,
}: {
  candidate: CandidateData;
  name: string;
  canWrite: boolean;
  canManage: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <p className="text-sm text-muted-foreground">
          <StatusBadge kind="candidate" value={candidate.status} />
          {candidate.position ? ` · ${candidate.position}` : ""}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm text-muted-foreground">
          {candidate.email ? (
            <a href={`mailto:${candidate.email}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
              <Mail className="size-3.5" aria-hidden />
              {candidate.email}
            </a>
          ) : null}
          {candidate.phone ? (
            <a href={`tel:${candidate.phone}`} className="inline-flex items-center gap-1.5 hover:text-foreground">
              <Phone className="size-3.5" aria-hidden />
              {candidate.phone}
            </a>
          ) : null}
          {candidate.profileUrl ? (
            <a
              href={candidate.profileUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <ExternalLink className="size-3.5" aria-hidden />
              Profilo
            </a>
          ) : null}
        </div>
      </div>

      {canWrite || canManage ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          {canWrite ? (
            <StatusAutoSelect
              id={candidate.id}
              status={candidate.status}
              options={statusOptions("candidate")}
              action={changeCandidateStatusAction}
              successMessage="Stato del candidato aggiornato"
              triggerClassName="h-9 w-auto"
              ariaLabel="Stato del candidato"
            />
          ) : null}
          {canManage ? (
            <ConfirmDeleteButton
              id={candidate.id}
              action={deleteCandidateAction}
              title="Eliminare il candidato?"
              description="Il candidato sparisce dall'elenco con i suoi colloqui e i voti. I dati restano nel database come soft delete."
              success="Candidato eliminato"
              redirectTo="/dashboard/colloqui"
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
