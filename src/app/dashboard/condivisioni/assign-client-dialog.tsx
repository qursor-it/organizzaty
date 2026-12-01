"use client";

import { useEffect, useState } from "react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { assignSubmissionToClientAction, type ShareActionState } from "./actions";

const INITIAL: ShareActionState = {};

/**
 * Assegna a un cliente un invio arrivato da una richiesta generica. Non c'è
 * un'opzione "nessun cliente": l'assegnazione è a senso unico — sposta i file
 * ricevuti nella cartella del cliente — e non esiste un verbo che li riporti
 * indietro.
 *
 * Stesso selettore dei dialog fratelli (`Combobox` con `name="clientId"`), ma
 * senza la voce vuota: qui il cliente è obbligatorio.
 */
export function AssignClientDialog({
  submissionId,
  uploaderName,
  clients,
  open,
  onOpenChange,
}: {
  submissionId: string;
  uploaderName: string;
  clients: { id: string; name: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [clientId, setClientId] = useState("");
  const [state, action, pending] = useFormAction(
    assignSubmissionToClientAction,
    INITIAL,
  );
  useActionToast(state);

  const formId = `assign-submission-${submissionId}`;

  useEffect(() => {
    if (!state.ok) return;
    onOpenChange(false);
  }, [state, onOpenChange]);

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    // Riaprendo dopo un "Annulla" il selettore riparte vuoto, senza strascichi
    // del giro prima (stessa regola del dialog di modifica).
    setClientId("");
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={handleOpenChange}
      title="Assegna a un cliente"
      description={`I file mandati da ${uploaderName} passano nella cartella del cliente scelto.`}
      className="sm:max-w-sm"
      footer={
        <ModalFormFooter
          formId={formId}
          submitLabel="Assegna"
          pendingLabel="Assegnazione…"
          pending={pending}
          disabled={clientId === ""}
          onCancel={() => handleOpenChange(false)}
          error={state.error}
        />
      }
    >
      <form id={formId} action={action} className="space-y-4">
        <input type="hidden" name="id" value={submissionId} />

        <div className="space-y-2">
          <Label htmlFor={`${formId}-client`}>Cliente</Label>
          <Combobox
            id={`${formId}-client`}
            name="clientId"
            value={clientId}
            onValueChange={setClientId}
            options={clients.map((c) => ({ value: c.id, label: c.name }))}
            placeholder="Scegli un cliente"
            searchPlaceholder="Cerca cliente…"
            emptyText="Nessun cliente."
            className="w-full"
          />
          <p className="text-xs text-muted-foreground">
            L&apos;assegnazione non si annulla: i file restano del cliente.
          </p>
        </div>
      </form>
    </ResponsiveModal>
  );
}
