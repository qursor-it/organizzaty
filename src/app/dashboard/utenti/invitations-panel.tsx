"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatRome } from "@/lib/datetime";
import { StatusBadge } from "@/lib/status-badge";
import type { InvitationView } from "@/modules/invitations/invitation.service";
import { resendInvitationAction, revokeInvitationAction } from "./actions";
import { describeEmailError, INVITATION_STATUS_LABELS } from "./invitation-labels";
import { InvitationLinkNotice } from "./invitation-link-notice";

const DATE = { day: "2-digit", month: "short", year: "numeric" } as const;

function DeliveryCell({ invitation }: { invitation: InvitationView }) {
  if (invitation.emailError) {
    return (
      <span className="text-sm text-destructive">
        Email non inviata: {describeEmailError(invitation.emailError)}
      </span>
    );
  }
  if (invitation.emailSentAt) {
    return (
      <span className="text-sm text-muted-foreground">
        Inviata il {formatRome(invitation.emailSentAt, DATE)}
      </span>
    );
  }
  return <span className="text-sm text-muted-foreground">-</span>;
}

function InvitationRow({
  invitation,
  onResent,
}: {
  invitation: InvitationView;
  onResent: (link: string, email: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const open = invitation.status === "pending" || invitation.status === "expired";

  function resend() {
    startTransition(async () => {
      const res = await resendInvitationAction(invitation.id);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      if (res.link) onResent(res.link, invitation.email);
      else if (res.emailError) {
        toast.warning(`Invito rinnovato, ma l'email non è partita: ${describeEmailError(res.emailError)}`);
      } else toast.success(res.message ?? "Invito rinviato");
      router.refresh();
    });
  }

  function revoke() {
    startTransition(async () => {
      const res = await revokeInvitationAction(invitation.id);
      setConfirmRevoke(false);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Invito revocato");
      router.refresh();
    });
  }

  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">{invitation.name}</div>
        <div className="text-sm text-muted-foreground">{invitation.email}</div>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <StatusBadge kind="role" value={invitation.role} />
      </TableCell>
      <TableCell>
        <Badge variant={invitation.status === "pending" ? "secondary" : "outline"}>
          {INVITATION_STATUS_LABELS[invitation.status]}
        </Badge>
      </TableCell>
      <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
        {formatRome(invitation.expiresAt, DATE)}
      </TableCell>
      <TableCell className="hidden lg:table-cell">
        <DeliveryCell invitation={invitation} />
      </TableCell>
      <TableCell className="text-right">
        {open ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={resend}>
              Rinvia
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirmRevoke(true)}>
              Revoca
            </Button>
            <ConfirmDialog
              open={confirmRevoke}
              onOpenChange={setConfirmRevoke}
              title="Revocare l'invito?"
              description={`Il link mandato a ${invitation.email} smette di funzionare. Potrai invitare di nuovo la persona in qualsiasi momento.`}
              confirmLabel="Revoca invito"
              pendingLabel="Revoca..."
              pending={pending}
              onConfirm={revoke}
            />
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

/** Inviti dell'azienda: in attesa, scaduti, accettati e revocati, con Rinvia e Revoca. */
export function InvitationsPanel({ invitations }: { invitations: InvitationView[] }) {
  // Il link di un rinvio senza SMTP: si mostra una volta e si perde alla chiusura.
  const [shown, setShown] = useState<{ link: string; email: string } | null>(null);

  return (
    <section className="space-y-3" aria-labelledby="inviti-titolo">
      <div>
        <h2 id="inviti-titolo" className="text-lg font-semibold tracking-tight">
          Inviti
        </h2>
        <p className="text-sm text-muted-foreground">
          Le persone invitate per email. Il link vale 7 giorni e si usa una volta sola.
        </p>
      </div>
      {invitations.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">Nessun invito per ora.</p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invitato</TableHead>
                <TableHead className="hidden sm:table-cell">Ruolo</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead className="hidden md:table-cell">Scade</TableHead>
                <TableHead className="hidden lg:table-cell">Invio</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.map((invitation) => (
                <InvitationRow
                  key={invitation.id}
                  invitation={invitation}
                  onResent={(link, email) => setShown({ link, email })}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {shown ? (
        <ResponsiveModal
          open
          onOpenChange={(o) => {
            if (!o) setShown(null);
          }}
          title="Invito rinviato"
          description="Il link nuovo sostituisce quello precedente."
        >
          <div className="space-y-4">
            <InvitationLinkNotice link={shown.link} email={shown.email} />
            <div className="flex justify-end">
              <Button type="button" onClick={() => setShown(null)}>
                Chiudi
              </Button>
            </div>
          </div>
        </ResponsiveModal>
      ) : null}
    </section>
  );
}
