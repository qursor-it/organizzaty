"use client";

import { Plus, Trash2 } from "lucide-react";
import { utcToWallInput, wallTimeToUtc } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { DateChipInput, TimeChipInput } from "../when-field";
import { TONE_DOT_CLASS } from "@/lib/status-badge";

export const MIN_SLOTS = 1;
export const MAX_SLOTS = 5;

export interface SlotDraft {
  start: string;
  end: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Fine di default = inizio + 1h (in ora di parete Rome), stessa logica di event-dialog.tsx. */
function plusOneHour(wall: string): string {
  if (!wall) return "";
  return utcToWallInput(new Date(wallTimeToUtc(wall).getTime() + 3_600_000));
}

/** Default per uno slot senza precompilazione: oggi alle 09:00 (ora Rome).
 * I chip data/ora mostrano sempre un valore concreto (niente più stato
 * "Seleziona data e ora"): un default sensato è più rapido da correggere
 * che un campo vuoto da compilare. */
function defaultSlotStart(): string {
  return `${utcToWallInput(new Date()).slice(0, 10)}T09:00`;
}

/** Una sola riga: proporre un unico orario è un caso d'uso normale. */
export function emptySlots(initialStart?: string): SlotDraft[] {
  const start = initialStart || defaultSlotStart();
  return [{ start, end: plusOneHour(start) }];
}

/** Nuova riga aggiunta a mano: stesso orario del precedente, giorno dopo —
 * il caso tipico di una proposta è offrire lo stesso slot su giorni diversi. */
function nextSlotFrom(last: SlotDraft): SlotDraft {
  const shift = (wall: string) =>
    utcToWallInput(new Date(wallTimeToUtc(wall).getTime() + DAY_MS));
  return { start: shift(last.start), end: shift(last.end) };
}

/** Card compatte di orari candidati (1-5), condivise dal dialog standalone
 * /proposte, dal tab "Proposta di call" del dialog unificato del calendario e
 * dall'aggiunta di orari a una proposta già aperta. Ogni card: barra ambra,
 * chip data (condivisa da inizio/fine: gli slot sono sempre nello stesso
 * giorno), chip orari inizio → fine, cestino. Il contratto di submit è
 * invariato: un hidden `slotStart`/`slotEnd` per riga, formato wall-clock
 * "YYYY-MM-DDTHH:mm".  */
export function ProposalSlotsFields({
  slots,
  onSlotsChange,
  label,
  max = MAX_SLOTS,
}: {
  slots: SlotDraft[];
  onSlotsChange: (next: SlotDraft[]) => void;
  /** Etichetta sopra le card; di default assente (la mette la riga icona del dialog). */
  label?: string;
  /** Tetto effettivo di righe: più basso quando la proposta ha già degli orari. */
  max?: number;
}) {
  function update(index: number, next: SlotDraft) {
    onSlotsChange(slots.map((s, i) => (i === index ? next : s)));
  }

  function setDate(index: number, dateStr: string) {
    const s = slots[index];
    update(index, {
      start: `${dateStr}T${s.start.slice(11, 16)}`,
      end: `${dateStr}T${s.end.slice(11, 16)}`,
    });
  }

  function setStartTime(index: number, time: string) {
    const s = slots[index];
    const start = `${s.start.slice(0, 10)}T${time}`;
    // Scegliendo l'inizio, la fine si aggiorna di default a +1h.
    update(index, { start, end: plusOneHour(start) });
  }

  function setEndTime(index: number, time: string) {
    const s = slots[index];
    const end = `${s.end.slice(0, 10)}T${time}`;
    // Guardia: una fine ≤ inizio ricade su +1h (la conferma vera resta allo Zod server-side).
    update(index, { ...s, end: end > s.start ? end : plusOneHour(s.start) });
  }

  function addSlot() {
    if (slots.length >= max) return;
    onSlotsChange([...slots, nextSlotFrom(slots[slots.length - 1] ?? emptySlots()[0])]);
  }

  function removeSlot(index: number) {
    if (slots.length <= MIN_SLOTS) return;
    onSlotsChange(slots.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-2">
      {label ? <span className="text-sm font-medium">{label}</span> : null}
      {slots.map((slot, i) => (
        <div
          key={i}
          className="flex flex-wrap items-center gap-2 rounded-md border p-2 pl-3"
        >
          <span
            aria-hidden
            className={cn("w-[3px] self-stretch rounded-full", TONE_DOT_CLASS.warning)}
          />
          <input type="hidden" name="slotStart" value={slot.start} />
          <input type="hidden" name="slotEnd" value={slot.end} />
          <DateChipInput
            id={`slot-${i}-date`}
            wall={slot.start}
            ariaLabel={`Giorno dell'orario ${i + 1}`}
            onSelect={(d) => setDate(i, d)}
          />
          <TimeChipInput
            id={`slot-${i}-start`}
            wall={slot.start}
            ariaLabel={`Inizio dell'orario ${i + 1}`}
            onSelect={(t) => setStartTime(i, t)}
          />
          <span aria-hidden className="px-0.5 text-muted-foreground">
            →
          </span>
          <TimeChipInput
            id={`slot-${i}-end`}
            wall={slot.end}
            ariaLabel={`Fine dell'orario ${i + 1}`}
            onSelect={(t) => setEndTime(i, t)}
            durationFrom={slot.start.slice(11, 16)}
          />
          {slots.length > MIN_SLOTS ? (
            <button
              type="button"
              onClick={() => removeSlot(i)}
              aria-label={`Rimuovi orario ${i + 1}`}
              className="ml-auto flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
            >
              <Trash2 className="size-4" />
            </button>
          ) : null}
        </div>
      ))}
      {slots.length < max ? (
        <button
          type="button"
          onClick={addSlot}
          className={cn(
            "flex w-full items-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-sm text-muted-foreground",
            "transition-colors hover:border-muted-foreground/40 hover:text-foreground",
          )}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Aggiungi orario
          <span className="ml-auto text-xs">
            {slots.length} di {max}
          </span>
        </button>
      ) : null}
    </div>
  );
}
