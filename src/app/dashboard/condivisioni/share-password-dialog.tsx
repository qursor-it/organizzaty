"use client";

import { useEffect, useState } from "react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { changeSharePasswordAction, type ShareActionState } from "./actions";

const INITIAL: ShareActionState = {};

/**
 * Nuova password di una condivisione, con conferma. La vecchia non si chiede:
 * non è recuperabile (in DB c'è solo l'hash) e chi gestisce le condivisioni
 * può già revocare il link.
 *
 * Il valore vive solo qui e nel FormData dell'azione: non torna indietro in
 * nessuno stato e non compare in nessun messaggio.
 */
export function SharePasswordDialog({
  shareId,
  shareTitle,
  open,
  onOpenChange,
}: {
  shareId: string;
  shareTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [state, action, pending] = useFormAction(
    changeSharePasswordAction,
    INITIAL,
  );
  useActionToast(state);

  const formId = `share-password-${shareId}`;
  const mismatch = confirm.length > 0 && confirm !== password;
  const valid = password.length >= 8 && password.length <= 72 && !mismatch && confirm.length > 0;

  useEffect(() => {
    if (!state.ok) return;
    setPassword("");
    setConfirm("");
    onOpenChange(false);
  }, [state, onOpenChange]);

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    // Alla chiusura (in un senso o nell'altro) i campi non restano scritti.
    setPassword("");
    setConfirm("");
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={handleOpenChange}
      title="Cambia password"
      description={`Chi ha già sbloccato «${shareTitle}» dovrà ridigitare la nuova password.`}
      className="sm:max-w-sm"
      footer={
        <ModalFormFooter
          formId={formId}
          submitLabel="Aggiorna password"
          pending={pending}
          disabled={!valid}
          onCancel={() => handleOpenChange(false)}
          error={state.error}
        />
      }
    >
      <form id={formId} action={action} className="space-y-4">
        <input type="hidden" name="id" value={shareId} />

        <div className="space-y-2">
          <Label htmlFor={`${formId}-new`}>Nuova password</Label>
          <Input
            id={`${formId}-new`}
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <p className="text-xs text-muted-foreground">Da 8 a 72 caratteri.</p>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`${formId}-confirm`}>Conferma password</Label>
          {/* Senza `name`: la conferma serve solo qui, non c'è ragione di
              spedire al server una seconda copia della password. */}
          <Input
            id={`${formId}-confirm`}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
          {mismatch ? (
            <p className="text-xs text-destructive">Le due password non coincidono.</p>
          ) : null}
        </div>
      </form>
    </ResponsiveModal>
  );
}
