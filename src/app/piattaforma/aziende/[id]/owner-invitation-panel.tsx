"use client";

import { useActionState, useEffect, useState } from "react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  inviteAnotherOwnerAction,
  resendOwnerInvitationAction,
  revokeOwnerInvitationAction,
} from "./owner-invitation-actions";

export interface OwnerInvitationItem {
  id: string;
  email: string;
  name: string;
  expiresAt: string;
  expired: boolean;
  emailSent: boolean;
  emailError: string | null;
}

/** Senza email attiva il link si vede una volta sola, qui: il database tiene solo l'hash. */
function LinkNotice({ link }: { link: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm">L&apos;invio delle email non &egrave; attivo: manda tu questo link.</p>
      <Input readOnly value={link} aria-label="Link dell'invito" onFocus={(e) => e.currentTarget.select()} />
    </div>
  );
}

function ErrorLine({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p className="text-sm text-destructive" role="alert">
      {error}
    </p>
  );
}

function ResendForm({
  organizationId,
  invitationId,
  onLink,
}: {
  organizationId: string;
  invitationId: string;
  onLink: (link: string) => void;
}) {
  const [state, formAction, pending] = useActionState(resendOwnerInvitationAction, {});
  useActionToast(state, undefined, { errors: false });
  useEffect(() => {
    if (state.link) onLink(state.link);
  }, [state.link, onLink]);
  return (
    <form action={formAction} className="space-y-1">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        Rinvia
      </Button>
      <ErrorLine error={state.error} />
    </form>
  );
}

function RevokeForm({
  organizationId,
  invitationId,
  onDone,
}: {
  organizationId: string;
  invitationId: string;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState(revokeOwnerInvitationAction, {});
  useActionToast(state, undefined, { errors: false });
  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <div className="space-y-1">
        <Label htmlFor={`revoke-${invitationId}`}>Motivo (almeno 10 caratteri)</Label>
        <Input id={`revoke-${invitationId}`} name="reason" required minLength={10} maxLength={500} />
      </div>
      <Button type="submit" variant="destructive" disabled={pending}>
        Revoca
      </Button>
      <ErrorLine error={state.error} />
    </form>
  );
}

/** "Revoca" apre una finestra con il motivo: l'azione lo richiede, quindi non basta una conferma secca. */
function RevokeButton({ organizationId, invitation }: { organizationId: string; invitation: OwnerInvitationItem }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setOpen(true)}>
        Revoca
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={`Revocare l'invito a ${invitation.email}?`}
        description="Il link smette di funzionare. Potrai invitare di nuovo la persona."
      >
        <RevokeForm organizationId={organizationId} invitationId={invitation.id} onDone={() => setOpen(false)} />
      </ResponsiveModal>
    </>
  );
}

function NewOwnerForm({ organizationId }: { organizationId: string }) {
  const [state, formAction, pending] = useActionState(inviteAnotherOwnerAction, {});
  useActionToast(state, undefined, { errors: false });
  return (
    <div className="space-y-3">
      <Alert variant="warning">
        <AlertDescription>
          L&apos;azienda non ha un owner attivo. Gli inviti in attesa vengono revocati.
        </AlertDescription>
      </Alert>
      <form action={formAction} className="space-y-3 rounded-lg border p-4">
        <h3 className="text-sm font-medium">Invita un altro owner</h3>
        <input type="hidden" name="organizationId" value={organizationId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="new-owner-name">Nome</Label>
            <Input id="new-owner-name" name="ownerName" required maxLength={120} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-owner-email">Email</Label>
            <Input id="new-owner-email" name="ownerEmail" type="email" required maxLength={254} />
          </div>
        </div>
        <Button type="submit" size="sm" disabled={pending}>
          Invia l&apos;invito
        </Button>
        <ErrorLine error={state.error} />
        {state.link && <LinkNotice link={state.link} />}
      </form>
    </div>
  );
}

export function OwnerInvitationPanel({
  organizationId,
  invitations,
  hasActiveOwner,
}: {
  organizationId: string;
  invitations: OwnerInvitationItem[];
  hasActiveOwner: boolean;
}) {
  const [link, setLink] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {invitations.length > 0 && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invitato</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead className="hidden md:table-cell">Scade il</TableHead>
                <TableHead className="hidden lg:table-cell">Invio</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.map((inv) => (
                <TableRow key={inv.id}>
                  <TableCell>
                    <div className="font-medium">{inv.name}</div>
                    <div className="text-sm text-muted-foreground">{inv.email}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={inv.expired ? "outline" : "secondary"}>{inv.expired ? "Scaduto" : "In attesa"}</Badge>
                  </TableCell>
                  <TableCell className="hidden text-sm tabular-nums md:table-cell">{inv.expiresAt}</TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">
                    {inv.emailSent ? (
                      "Email inviata"
                    ) : inv.emailError ? (
                      <span className="text-destructive">Email non inviata: {inv.emailError}</span>
                    ) : (
                      "-"
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-start justify-end gap-2">
                      <ResendForm organizationId={organizationId} invitationId={inv.id} onLink={setLink} />
                      <RevokeButton organizationId={organizationId} invitation={inv} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {link && <LinkNotice link={link} />}
      {!hasActiveOwner && <NewOwnerForm organizationId={organizationId} />}
    </div>
  );
}
