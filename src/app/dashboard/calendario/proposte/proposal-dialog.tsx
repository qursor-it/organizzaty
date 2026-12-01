"use client";

import { cloneElement, isValidElement, useEffect, useState } from "react";
import { Building2, CalendarCheck, Link2, MessageSquare, PlusCircle, Users } from "lucide-react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { ParticipantsField } from "../participants-field";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { ClientField, DescriptionField, QuickRow, TitleField } from "../shared-fields";
import { SwitchRow } from "../switch-row";
import { createProposalAction, type ProposalState } from "./actions";
import { emptySlots, ProposalSlotsFields, type SlotDraft } from "./proposal-slots-fields";
import { PublicLinkDialog } from "./public-link-dialog";

/**
 * Corpo "quick entry" del form proposta: titolo grande senza bordo + righe con
 * icona (orari candidati, cliente, partecipanti, descrizione, link esterno).
 * Interamente controllato dal chiamante, così il tab "Proposta di call" del
 * dialog evento può condividere titolo/descrizione/cliente/partecipanti col
 * tab "Evento" senza perdere nulla al cambio tab. Niente <form> qui dentro:
 * lo fornisce il chiamante (con il proprio submit).
 */
export function ProposalQuickFields({
  idPrefix,
  clients,
  users,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  clientId,
  onClientIdChange,
  internalIds,
  onInternalIdsChange,
  externalEmails,
  onExternalEmailsChange,
  slots,
  onSlotsChange,
  fixedClientId,
}: {
  idPrefix: string;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  title: string;
  onTitleChange: (v: string) => void;
  description: string;
  onDescriptionChange: (v: string) => void;
  clientId: string;
  onClientIdChange: (v: string) => void;
  internalIds: Set<string>;
  onInternalIdsChange: (next: Set<string>) => void;
  externalEmails: string[];
  onExternalEmailsChange: (next: string[]) => void;
  slots: SlotDraft[];
  onSlotsChange: (next: SlotDraft[]) => void;
  /** Cliente deciso dal contesto (scheda cliente): riga nascosta, valore in un
   * hidden input — come nel tab "Evento" dello stesso dialog. */
  fixedClientId?: string;
}) {
  return (
    <div className="space-y-4">
      <TitleField
        idPrefix={idPrefix}
        variant="bare"
        title={title}
        onTitleChange={onTitleChange}
        placeholder="Es. Demo prodotto per Rossi"
      />

      <QuickRow icon={CalendarCheck}>
        <div className="space-y-2 pt-1.5">
          <span className="block text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Orari candidati
          </span>
          <ProposalSlotsFields slots={slots} onSlotsChange={onSlotsChange} />
        </div>
      </QuickRow>

      {fixedClientId ? (
        <input type="hidden" name="clientId" value={fixedClientId} />
      ) : (
        <QuickRow icon={Building2}>
          <ClientField
            idPrefix={idPrefix}
            variant="bare"
            clientId={clientId}
            onClientIdChange={onClientIdChange}
            clients={clients}
          />
        </QuickRow>
      )}

      <QuickRow icon={Users}>
        <ParticipantsField
          idPrefix={idPrefix}
          users={users}
          participantIds={Array.from(internalIds)}
          onParticipantIdsChange={(ids) => onInternalIdsChange(new Set(ids))}
          externalEmails={externalEmails}
          onExternalEmailsChange={onExternalEmailsChange}
          className="pt-1"
        />
      </QuickRow>

      <QuickRow icon={MessageSquare}>
        <DescriptionField
          idPrefix={idPrefix}
          variant="bare"
          description={description}
          onDescriptionChange={onDescriptionChange}
          placeholder="Aggiungi una descrizione…"
        />
      </QuickRow>

      <QuickRow icon={Link2}>
        <SwitchRow
          id={`${idPrefix}-share-externally`}
          name="shareExternally"
          label="Condividi con un link esterno"
          sublabel="Il destinatario sceglie gli orari che gli vanno bene, senza login"
          defaultChecked={false}
        />
      </QuickRow>
    </div>
  );
}

export function ProposalFormFields({
  clients,
  users,
  action,
  pending,
  initialStart,
}: {
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  action: (formData: FormData) => void;
  pending: boolean;
  /** Precompila lo start del primo slot (es. click su un giorno/ora del calendario). */
  initialStart?: string;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState("");
  const [internalIds, setInternalIds] = useState<Set<string>>(new Set());
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [slots, setSlots] = useState(emptySlots(initialStart));

  return (
    <form action={action} className="space-y-4">
      <ProposalQuickFields
        idPrefix="cp-standalone"
        clients={clients}
        users={users}
        title={title}
        onTitleChange={setTitle}
        description={description}
        onDescriptionChange={setDescription}
        clientId={clientId}
        onClientIdChange={setClientId}
        internalIds={internalIds}
        onInternalIdsChange={setInternalIds}
        externalEmails={externalEmails}
        onExternalEmailsChange={setExternalEmails}
        slots={slots}
        onSlotsChange={setSlots}
      />

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Creazione…" : "Crea proposta"}
        </Button>
      </div>
    </form>
  );
}

export function ProposalDialog({
  clients,
  users,
  trigger,
}: {
  clients: { id: string; name: string }[];
  users: { id: string; name: string; googleCalendarEmail: string | null }[];
  /** Override del bottone di apertura di default (es. il FAB mobile). */
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [publicToken, setPublicToken] = useState<string | null>(null);
  const [state, action, pending] = useFormAction(
    createProposalAction,
    {} as ProposalState,
  );

  useActionToast(state);

  useEffect(() => {
    if (state.success) {
      setOpen(false);
      if (state.publicToken) {
        setPublicToken(state.publicToken);
        setLinkPromptOpen(true);
      }
    }
  }, [state]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) setFormKey((k) => k + 1);
  }

  const openTrigger =
    trigger && isValidElement(trigger)
      ? cloneElement(trigger as React.ReactElement<{ onClick?: () => void }>, {
          onClick: () => handleOpenChange(true),
        })
      : trigger;

  return (
    <>
      {openTrigger ?? (
        <Button onClick={() => handleOpenChange(true)}>
          <PlusCircle className="mr-2 size-4" />
          Nuova proposta
        </Button>
      )}

      <ResponsiveModal open={open} onOpenChange={handleOpenChange} title="Nuova proposta di call">
        <ProposalFormFields
          key={formKey}
          clients={clients}
          users={users}
          action={action}
          pending={pending}
        />
        {state.error ? <p className="mt-4 text-sm text-destructive">{state.error}</p> : null}
      </ResponsiveModal>

      <PublicLinkDialog
        open={linkPromptOpen}
        onOpenChange={setLinkPromptOpen}
        token={publicToken}
      />
    </>
  );
}
