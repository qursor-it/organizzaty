import Link from "next/link";
import { ChevronLeft, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/lib/status-badge";
import type { CallProposalWithSlots } from "@/modules/call-proposals/call-proposal.types";
import { CancelProposalMenuItem } from "./proposal-actions";
import { CopyPublicLinkButton } from "./proposal-public-link";

/**
 * Testata della pagina di dettaglio: link indietro, titolo + badge stato,
 * descrizione, e a destra "Copia link pubblico" + menu "..." con "Annulla
 * proposta" (entrambi condizionati a stato/permessi).
 */
export function ProposalDetailHeader({
  proposal,
  canManage,
}: {
  proposal: CallProposalWithSlots;
  canManage: boolean;
}) {
  const isPending = proposal.status === "pending";

  return (
    <div className="space-y-2">
      <Link
        href="/dashboard/calendario/proposte"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-3.5" />
        Proposte di call
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="flex flex-wrap items-center gap-2.5 text-2xl font-semibold tracking-tight">
            {proposal.title}
            <StatusBadge kind="callProposal" value={proposal.status} />
          </h1>
          {proposal.description ? (
            <p className="text-sm text-muted-foreground">{proposal.description}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {proposal.publicToken && isPending ? (
            <CopyPublicLinkButton token={proposal.publicToken} />
          ) : null}
          {canManage && isPending ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" aria-label="Altre azioni">
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <CancelProposalMenuItem proposalId={proposal.id} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
    </div>
  );
}
