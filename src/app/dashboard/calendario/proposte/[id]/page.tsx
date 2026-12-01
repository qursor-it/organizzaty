import { notFound, redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { getProposal } from "@/modules/call-proposals/call-proposal.service";
import {
  canConfirmOrCancelProposal,
  canManageCallProposals,
} from "@/modules/call-proposals/call-proposal.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { ProposalDetailBody } from "../proposal-detail-body";
import { ProposalDetailHeader } from "../proposal-detail-header";

export default async function CallProposalDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  // Senza il modulo la card e non la pagina
  // d'errore: il service risponderebbe PermissionDeniedError.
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

  const { id } = await params;
  const proposal = await getProposal(actor, id).catch((e) => {
    if (e instanceof NotFoundError) return null;
    throw e;
  });
  if (!proposal) notFound();

  const [clients, users] = await Promise.all([
    listClientOptions(actor),
    listUserOptions(actor),
  ]);
  const userNames = await resolveUserNames([
    ...proposal.invitedUserIds,
    ...proposal.slots.flatMap((s) => s.voterUserIds),
    ...(proposal.createdById ? [proposal.createdById] : []),
  ]);
  const canManage = canConfirmOrCancelProposal(actor, proposal.createdById);

  return (
    <div className="space-y-6">
      <ProposalDetailHeader proposal={proposal} canManage={canManage} />
      <ProposalDetailBody
        proposal={proposal}
        clients={clients}
        users={users}
        userNames={userNames}
        actorId={actor.id}
        canManage={canManage}
      />
    </div>
  );
}
