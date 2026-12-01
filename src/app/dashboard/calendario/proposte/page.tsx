import Link from "next/link";
import { redirect } from "next/navigation";
import { Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { listProposals } from "@/modules/call-proposals/call-proposal.service";
import {
  canConfirmOrCancelProposal,
  canManageCallProposals,
} from "@/modules/call-proposals/call-proposal.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { PageHeader } from "../../_components/page-header";
import { proposalListSubLabel } from "./proposal-slot-status";
import { ProposalDialog } from "./proposal-dialog";
import { ProposalTable, type ProposalRowData } from "./proposal-table";

const BASE_PATH = "/dashboard/calendario/proposte";

export default async function CallProposalsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    status?: string;
    search?: string;
    clientId?: string;
  }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  // Senza il modulo la card e non la pagina d'errore: il service risponderebbe
  // PermissionDeniedError.
  if (!canManageCallProposals(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per vedere le proposte di call.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const page = Number(sp.page ?? "1") || 1;

  const [proposalsRes, clients, users] = await Promise.all([
    listProposals(actor, {
      page,
      pageSize: sp.pageSize ?? "20",
      status: sp.status || undefined,
      search: sp.search || undefined,
      clientId: sp.clientId || undefined,
    }),
    listClientOptions(actor),
    listUserOptions(actor),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const voterNames = await resolveUserNames([
    ...new Set(proposalsRes.items.flatMap((p) => p.slots.flatMap((s) => s.voterUserIds))),
  ]);

  const rows: ProposalRowData[] = proposalsRes.items.map((p) => {
    const confirmedSlot = p.slots.find((s) => s.id === p.confirmedSlotId);
    const internalVoterIds = [...new Set(p.slots.flatMap((s) => s.voterUserIds))];
    return {
      id: p.id,
      title: p.title,
      status: p.status,
      clientId: p.clientId,
      clientName: p.clientId ? (clientName.get(p.clientId) ?? null) : null,
      subLabel: proposalListSubLabel(p, p.slots, confirmedSlot),
      internalVoterIds,
      voterNames: Object.fromEntries(internalVoterIds.flatMap((id) => (voterNames.has(id) ? [[id, voterNames.get(id)!]] : []))),
      externalSelectedCount: p.externalSelectedSlotIds.length,
      externalDeclined: p.externalDeclinedAt !== null,
      publicToken: p.publicToken,
      canManage: canConfirmOrCancelProposal(actor, p.createdById),
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Proposte di call"
        description={`${proposalsRes.total} ${proposalsRes.total === 1 ? "proposta" : "proposte"} · proponi più orari e raccogli disponibilità prima di fissare la call.`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/dashboard/calendario">
                <Calendar className="mr-2 size-4" />
                Calendario
              </Link>
            </Button>
            <ProposalDialog clients={clients} users={users} />
          </>
        }
      />

      <ProposalTable
        proposals={rows}
        users={users}
        clients={clients}
        basePath={BASE_PATH}
        searchParams={{ status: sp.status, search: sp.search, clientId: sp.clientId }}
        page={proposalsRes.page}
        pageSize={proposalsRes.pageSize}
        total={proposalsRes.total}
        search={sp.search ?? ""}
        status={sp.status ?? ""}
        clientId={sp.clientId ?? ""}
        clientOptions={clients.map((c) => ({ value: c.id, label: c.name }))}
      />
    </div>
  );
}
