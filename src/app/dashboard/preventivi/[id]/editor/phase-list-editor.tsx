"use client";

import { useId, useState } from "react";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import { RichTextInput } from "@/components/editor/rich-text-input";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCount, formatMoney, sumMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  emptyPhase,
  moveBy,
  moveItem,
  phaseAmount,
  totalEffortDays,
  type PhaseState,
} from "./editor-state";
import { ReorderButtons } from "./reorder-buttons";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/**
 * Elenco ordinato delle fasi di lavoro (le `QuoteLine` del preventivo, che nel
 * documento si leggono come fasi).
 *
 * Quantità e aliquota di riga non compaiono: il documento ragiona per fase e
 * per importo, la quantità è sempre 1 (vedi `buildSaveRequest`). Lo sconto di
 * riga resta fuori dalla UI per la stessa ragione — l'importo che si scrive è
 * già quello che il cliente legge — ma viene conservato se una riga arriva dal
 * form classico.
 *
 * Una fase senza titolo resta in pagina ma non viene salvata: lo schema
 * pretende un titolo e un documento in lavorazione non deve poter bloccare
 * l'autosalvataggio di tutto il resto.
 */
export function PhaseListEditor({
  phases,
  currency,
  disabled,
  onChange,
}: {
  phases: PhaseState[];
  currency: string;
  disabled: boolean;
  /**
   * Aggiornamento espresso come FUNZIONE sull'elenco corrente, non come nuovo
   * array. TipTap registra il suo `onUpdate` una volta sola, alla creazione
   * dell'istanza (`Editor.setOptions` non ri-aggancia gli ascoltatori): la
   * callback che arriva dal campo rich-text di una fase è quella del primo
   * render, e se catturasse `phases` riscriverebbe l'elenco con una versione
   * vecchia, perdendo tutto ciò che si è scritto nel frattempo nelle altre
   * fasi. Con un updater non c'è nulla da catturare.
   */
  onChange: (
    update: (prev: PhaseState[]) => PhaseState[],
    immediate?: boolean,
  ) => void;
}) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const totalDays = totalEffortDays(phases);
  // Stessa somma dell'anteprima (`sumMoney`, non un `+` in libertà): le due
  // cifre sullo schermo non devono poter differire di un centesimo.
  const subtotal = sumMoney(phases.map(phaseAmount));
  const pendingRemoval = phases.find((phase) => phase.key === confirmKey);

  function patchPhase(key: string, values: Partial<PhaseState>) {
    onChange((prev) =>
      prev.map((phase) => (phase.key === key ? { ...phase, ...values } : phase)),
    );
  }

  function removePhase(key: string) {
    onChange((prev) => prev.filter((phase) => phase.key !== key), true);
    setConfirmKey(null);
  }

  /** Una fase è "vuota" se cancellarla non perde nulla: niente conferma. */
  function isEmpty(phase: PhaseState): boolean {
    return (
      !phase.title.trim() &&
      !phase.subtitle.trim() &&
      !phase.deliverable.trim() &&
      !phase.descriptionHtml.trim() &&
      !phase.unitPrice.trim() &&
      !phase.effortDays.trim()
    );
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {phases.map((phase, index) => (
          <PhaseCard
            key={phase.key}
            phase={phase}
            index={index}
            count={phases.length}
            currency={currency}
            disabled={disabled}
            dragging={dragKey === phase.key}
            onPatch={(values) => patchPhase(phase.key, values)}
            onMove={(delta) => onChange((prev) => moveBy(prev, index, delta), true)}
            onRemove={() =>
              isEmpty(phase) ? removePhase(phase.key) : setConfirmKey(phase.key)
            }
            onDragStart={() => setDragKey(phase.key)}
            onDragOver={() => {
              if (!dragKey || dragKey === phase.key) return;
              // Riordino durante il trascinamento: il salvataggio parte dalla
              // pausa che segue l'ultimo spostamento, quindi in rete va solo
              // l'ordine finale.
              onChange((prev) => {
                const from = prev.findIndex((p) => p.key === dragKey);
                return from < 0 ? prev : moveItem(prev, from, index);
              });
            }}
            onDragEnd={() => setDragKey(null)}
          />
        ))}
      </ul>

      {phases.length === 0 ? (
        <EmptyState title="Nessuna fase" hint="Aggiungine una per comporre il corpo del preventivo." />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChange((prev) => [...prev, emptyPhase()], true)}
        >
          <Plus className="size-4" />
          Aggiungi fase
        </Button>

        {phases.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            {totalDays !== null ? (
              <>
                <span className="font-medium text-foreground">
                  {formatCount(totalDays)}
                </span>{" "}
                {totalDays === 1 ? "giornata" : "giornate"} ·{" "}
              </>
            ) : null}
            Imponibile{" "}
            <span className="font-medium text-foreground">
              {formatMoney(subtotal, "it-IT", { currency })}
            </span>
          </p>
        ) : null}
      </div>

      <AlertDialog
        open={pendingRemoval !== undefined}
        onOpenChange={(open) => {
          if (!open) setConfirmKey(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Eliminare la fase «{pendingRemoval?.title.trim() || "senza titolo"}»?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Testo, deliverable e importo della fase vengono rimossi dal
              documento al prossimo salvataggio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => confirmKey && removePhase(confirmKey)}
            >
              Elimina fase
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PhaseCard({
  phase,
  index,
  count,
  currency,
  disabled,
  dragging,
  onPatch,
  onMove,
  onRemove,
  onDragStart,
  onDragOver,
  onDragEnd,
}: {
  phase: PhaseState;
  index: number;
  count: number;
  currency: string;
  disabled: boolean;
  dragging: boolean;
  onPatch: (values: Partial<PhaseState>) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
}) {
  const fieldId = useId();
  // Il trascinamento si arma solo dalla maniglia: una card interamente
  // `draggable` impedirebbe di selezionare il testo dentro i suoi campi.
  const [armed, setArmed] = useState(false);

  return (
    <li
      draggable={armed && !disabled}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver();
      }}
      onDragEnd={() => {
        setArmed(false);
        onDragEnd();
      }}
      className={cn(
        "space-y-4 rounded-lg border bg-card p-4",
        dragging && "opacity-50",
      )}
    >
      <div className="flex items-center gap-1">
        <span
          role="presentation"
          title="Trascina per riordinare"
          onPointerDown={() => setArmed(true)}
          onPointerUp={() => setArmed(false)}
          className="cursor-grab p-1 text-muted-foreground/60"
        >
          <GripVertical className="size-4" />
        </span>
        <span className="mr-auto text-sm font-semibold text-muted-foreground">
          Fase {index + 1}
        </span>
        <ReorderButtons
          label={`fase ${index + 1}`}
          index={index}
          count={count}
          disabled={disabled}
          onMove={onMove}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={`Elimina fase ${index + 1}`}
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </Button>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${fieldId}-title`}>Titolo</Label>
        <Input
          id={`${fieldId}-title`}
          value={phase.title}
          disabled={disabled}
          placeholder="Es. Analisi e progettazione"
          onChange={(e) => onPatch({ title: e.target.value })}
        />
        {!phase.title.trim() ? (
          <p className="text-xs text-muted-foreground">
            Senza titolo la fase non viene salvata.
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${fieldId}-subtitle`}>Sottotitolo</Label>
          <Input
            id={`${fieldId}-subtitle`}
            value={phase.subtitle}
            disabled={disabled}
            placeholder="Es. Settimane 1-2"
            onChange={(e) => onPatch({ subtitle: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${fieldId}-deliverable`}>Deliverable</Label>
          <Input
            id={`${fieldId}-deliverable`}
            value={phase.deliverable}
            disabled={disabled}
            placeholder="Cosa consegna questa fase"
            onChange={(e) => onPatch({ deliverable: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${fieldId}-days`}>Giornate stimate</Label>
          <Input
            id={`${fieldId}-days`}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.5}
            value={phase.effortDays}
            disabled={disabled}
            placeholder="Es. 5"
            onChange={(e) => onPatch({ effortDays: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${fieldId}-amount`}>Importo ({currency})</Label>
          <Input
            id={`${fieldId}-amount`}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.01}
            value={phase.unitPrice}
            disabled={disabled}
            placeholder="0,00"
            onChange={(e) => onPatch({ unitPrice: e.target.value })}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Descrizione</Label>
        <RichTextInput
          value={phase.descriptionHtml}
          editable={!disabled}
          minHeightPx={110}
          ariaLabel={`Descrizione della fase ${index + 1}`}
          placeholder="Cosa comprende la fase, come si lavora, cosa serve dal cliente…"
          onChange={(html) => onPatch({ descriptionHtml: html })}
        />
      </div>
    </li>
  );
}
