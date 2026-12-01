"use client";

import { useEffect, useState, useTransition } from "react";
import { CalendarPlus, Check, PlusCircle, Trash2 } from "lucide-react";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  addSlotsAction,
  cancelProposalAction,
  confirmSlotAction,
  voteOnSlotAction,
  type ProposalState,
} from "./actions";
import { emptySlots, MAX_SLOTS, ProposalSlotsFields, type SlotDraft } from "./proposal-slots-fields";

const EMPTY: ProposalState = {};

/**
 * Switch "Sono disponibile". Stato locale e ottimistico: se il server
 * rifiuta il voto (proposta confermata o annullata da qualcun altro mentre la
 * pagina era aperta) lo switch torna com'era e il motivo arriva come toast —
 * prima l'errore risaliva fino alla schermata d'errore di Next.
 */
export function VoteSwitch({
  proposalId,
  slotId,
  checked: checkedFromServer,
  disabled = false,
  layout = "row",
}: {
  proposalId: string;
  slotId: string;
  checked: boolean;
  /** Proposta scaduta: lo switch resta visibile ma non votabile da qui. */
  disabled?: boolean;
  /** "row" (switch + etichetta accanto, dettaglio) o "column" (switch sopra,
   * etichetta piccola sotto — righe compatte del dialog di voto). */
  layout?: "row" | "column";
}) {
  const [state, dispatch, pending] = useFormAction(voteOnSlotAction, EMPTY);
  const [, startTransition] = useTransition();
  const [checked, setChecked] = useState(checkedFromServer);
  useActionToast(state);

  // Riallineamento al server quando i dati rientrano davvero. NON va fatto al
  // solo cambio di `state`: l'azione risponde prima del refresh, quindi lo
  // switch tornerebbe al valore vecchio per un istante prima di riflettere il
  // voto appena espresso.
  useEffect(() => setChecked(checkedFromServer), [checkedFromServer]);

  // Voto rifiutato (proposta confermata o annullata da qualcun altro): lo
  // switch torna com'era, il motivo arriva dal toast.
  useEffect(() => {
    if (state.error) setChecked(checkedFromServer);
  }, [state, checkedFromServer]);

  function toggle(next: boolean) {
    setChecked(next);
    const formData = new FormData();
    formData.set("proposalId", proposalId);
    formData.set("slotId", slotId);
    formData.set("available", next ? "true" : "false");
    // Fuori da una transition React scarta l'aggiornamento ottimistico appena
    // fatto (e `pending` non si aggiorna): lo switch tornerebbe indietro per
    // un istante prima di riflettere il voto.
    startTransition(() => dispatch(formData));
  }

  const isDisabled = disabled || pending;

  if (layout === "column") {
    return (
      <div className="flex shrink-0 flex-col items-center gap-1">
        <Switch
          checked={checked}
          disabled={isDisabled}
          onCheckedChange={toggle}
          aria-label="Sono disponibile"
        />
        <span className="text-xs text-muted-foreground">Disponibile</span>
      </div>
    );
  }

  return (
    <label
      className={cn(
        "flex shrink-0 items-center gap-2 text-sm",
        checked ? "font-medium text-foreground" : "text-muted-foreground",
      )}
    >
      <Switch checked={checked} disabled={isDisabled} onCheckedChange={toggle} />
      Sono disponibile
    </label>
  );
}

export function ConfirmSlotButton({
  proposalId,
  slotId,
  label = "Conferma orario",
  variant = "default",
}: {
  proposalId: string;
  slotId: string;
  label?: string;
  /** Primario sullo slot evidenziato (isHighlightedSlot), outline sugli altri. */
  variant?: "default" | "outline";
}) {
  const [state, dispatch, pending] = useFormAction(confirmSlotAction, EMPTY);
  useActionToast(state);
  return (
    <form action={dispatch}>
      <input type="hidden" name="proposalId" value={proposalId} />
      <input type="hidden" name="slotId" value={slotId} />
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        <Check className="size-3.5" />
        {pending ? "Conferma…" : label}
      </Button>
    </form>
  );
}

export function CancelProposalButton({
  proposalId,
  className,
}: {
  proposalId: string;
  className?: string;
}) {
  const [state, dispatch, pending] = useFormAction(cancelProposalAction, EMPTY);
  useActionToast(state);
  return (
    <form action={dispatch}>
      <input type="hidden" name="proposalId" value={proposalId} />
      <Button
        type="submit"
        variant="ghost"
        disabled={pending}
        className={cn("text-destructive hover:bg-destructive/10 hover:text-destructive", className)}
      >
        <Trash2 className="size-4" />
        {pending ? "Annullamento…" : "Annulla proposta"}
      </Button>
    </form>
  );
}

/**
 * Voce "Annulla proposta" per il menu "..." dell'header di dettaglio: stessa
 * azione di CancelProposalButton, nel guscio di un DropdownMenuItem.
 */
export function CancelProposalMenuItem({ proposalId }: { proposalId: string }) {
  const [state, dispatch, pending] = useFormAction(cancelProposalAction, EMPTY);
  useActionToast(state);
  return (
    <DropdownMenuItem
      variant="destructive"
      disabled={pending}
      onSelect={(e) => {
        e.preventDefault();
        const formData = new FormData();
        formData.set("proposalId", proposalId);
        dispatch(formData);
      }}
    >
      <Trash2 className="size-4" />
      {pending ? "Annullamento…" : "Annulla proposta"}
    </DropdownMenuItem>
  );
}

/**
 * Aggiunge orari a una proposta già aperta senza rifarla da capo: i voti
 * raccolti e il link pubblico già inviato restano validi.
 */
export function AddSlotsForm({
  proposalId,
  currentSlotCount,
}: {
  proposalId: string;
  currentSlotCount: number;
}) {
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState<SlotDraft[]>(emptySlots());
  const [state, dispatch, pending] = useFormAction(addSlotsAction, EMPTY);
  useActionToast(state);

  useEffect(() => {
    if (state.success) {
      setOpen(false);
      setSlots(emptySlots());
    }
  }, [state]);

  const rimanenti = MAX_SLOTS - currentSlotCount;
  if (rimanenti <= 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Hai raggiunto il massimo di {MAX_SLOTS} orari candidati.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
      >
        <PlusCircle className="size-3.5" />
        Aggiungi altri orari candidati (max {MAX_SLOTS})
      </button>
    );
  }

  return (
    <form action={dispatch} className="space-y-3 rounded-lg border p-3">
      <input type="hidden" name="proposalId" value={proposalId} />
      <ProposalSlotsFields
        slots={slots}
        onSlotsChange={setSlots}
        label={`Nuovi orari (ne puoi aggiungere ancora ${rimanenti})`}
        max={rimanenti}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Aggiunta…" : "Aggiungi"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Annulla
        </Button>
      </div>
    </form>
  );
}

/** Scorciatoia per portarsi la call confermata su Google Calendar. */
export function GoogleCalendarButton({ url }: { url: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={url} target="_blank" rel="noopener noreferrer">
        <CalendarPlus className="mr-2 size-4" />
        Aggiungi a Google Calendar
      </a>
    </Button>
  );
}
