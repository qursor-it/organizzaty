"use client";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProposalPublicLinkBox } from "./proposal-public-link";

/** Dialog di follow-up dopo la creazione di una proposta condivisa esternamente. */
export function PublicLinkDialog({
  open,
  onOpenChange,
  token,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  token: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Link pubblico generato</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Condividi questo link con il destinatario esterno per fargli scegliere
          gli orari che preferisce.
        </p>
        {token ? <ProposalPublicLinkBox token={token} /> : null}
      </DialogContent>
    </Dialog>
  );
}
