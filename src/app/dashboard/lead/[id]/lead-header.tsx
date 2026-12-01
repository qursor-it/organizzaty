import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatusBadge, statusOptions } from "@/lib/status-badge";
import type { LeadData } from "@/modules/leads/lead.types";
import { ConfirmDeleteButton } from "../../_components/confirm-delete-button";
import { StatusAutoSelect } from "../../_components/status-auto-select";
import {
  changeLeadStatusAction,
  convertLeadAction,
  deleteLeadAction,
} from "../actions";
import { formatEur } from "@/lib/format";

export function LeadHeader({
  lead,
  manage,
}: {
  lead: LeadData;
  manage: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{lead.name}</h1>
          <p className="text-sm text-muted-foreground">
            <StatusBadge kind="lead" value={lead.status} />
            {lead.companyName ? ` · ${lead.companyName}` : ""}
          </p>
        </div>
        {lead.estimatedValue != null ? (
          <div className="text-right">
            <p className="text-xs text-muted-foreground">Valore stimato</p>
            <p className="text-2xl font-semibold tabular-nums">
              {formatEur(lead.estimatedValue)}
            </p>
          </div>
        ) : null}
      </div>

      {manage ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <StatusAutoSelect
            id={lead.id}
            status={lead.status}
            options={statusOptions("lead", ["won", "lost"])}
            action={changeLeadStatusAction}
            successMessage="Stato lead aggiornato"
            triggerClassName="h-9 w-auto"
          />
          {lead.convertedClientId ? (
            <Button asChild variant="outline">
              <Link href={`/dashboard/clienti/${lead.convertedClientId}`}>
                Vai al cliente
              </Link>
            </Button>
          ) : (
            <form action={convertLeadAction}>
              <input type="hidden" name="id" value={lead.id} />
              <Button type="submit">Converti in cliente</Button>
            </form>
          )}
          <ConfirmDeleteButton
            id={lead.id}
            action={deleteLeadAction}
            title="Eliminare il cliente potenziale?"
            description="Il cliente potenziale verra rimosso dalle liste e dai dettagli. I dati restano nel database come soft delete."
            success="Cliente potenziale eliminato"
            redirectTo="/dashboard/lead"
          />
        </div>
      ) : null}
    </div>
  );
}
