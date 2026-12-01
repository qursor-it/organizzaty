"use client";

import { useActionState, useEffect, useState } from "react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { resetUserTotpAction, type ResetTotpState } from "./totp-actions";

export interface TotpMemberItem {
  userId: string;
  name: string;
  email: string;
  /** Data di attivazione gia' formattata (fuso di Roma). */
  since: string;
  isPlatformAdmin: boolean;
}

function ResetForm({ organizationId, member, onDone }: { organizationId: string; member: TotpMemberItem; onDone: () => void }) {
  const [state, formAction, pending] = useActionState<ResetTotpState, FormData>(resetUserTotpAction, {});
  useActionToast(state, undefined, { errors: false });
  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="userId" value={member.userId} />
      <div className="space-y-1">
        <Label htmlFor={`reset-totp-${member.userId}`}>Motivo (almeno 10 caratteri)</Label>
        <Input id={`reset-totp-${member.userId}`} name="reason" required minLength={10} maxLength={500} />
      </div>
      {state.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="destructive" disabled={pending}>
        Azzera
      </Button>
    </form>
  );
}

function ResetButton({ organizationId, member }: { organizationId: string; member: TotpMemberItem }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setOpen(true)}>
        Azzera
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={`Azzerare il codice a due passaggi di ${member.email}?`}
        description="Da fare solo se ha perso telefono e codici di recupero. L'utente rientra con la sola password, le sue sessioni si chiudono e riceve un'email. Resta nel registro, con il tuo nome e il motivo."
      >
        <ResetForm organizationId={organizationId} member={member} onDone={() => setOpen(false)} />
      </ResponsiveModal>
    </>
  );
}

export function TotpSection({ organizationId, members }: { organizationId: string; members: TotpMemberItem[] }) {
  if (members.length === 0) {
    return <p className="text-sm text-muted-foreground">Nessun membro attivo ha attivato il codice a due passaggi.</p>;
  }
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Utente</TableHead>
            <TableHead>Attivo dal</TableHead>
            <TableHead className="w-0" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => (
            <TableRow key={m.userId}>
              <TableCell>
                <div className="font-medium">{m.name}</div>
                <div className="text-sm text-muted-foreground">{m.email}</div>
              </TableCell>
              <TableCell className="text-sm tabular-nums">{m.since}</TableCell>
              <TableCell className="text-right">
                {m.isPlatformAdmin ? (
                  <span className="text-xs text-muted-foreground">Amministratore: si azzera solo con lo script</span>
                ) : (
                  <ResetButton organizationId={organizationId} member={m} />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
