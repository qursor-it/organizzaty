"use client";

import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  emptyTimelineRow,
  moveBy,
  type TimelineRowState,
} from "./editor-state";
import { ReorderButtons } from "./reorder-buttons";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Tetto imposto da `updateQuoteDocumentSchema` (`.max(50)`). */
const MAX_TIMELINE_ITEMS = 50;

/**
 * Tempistiche del progetto: coppie etichetta/periodo, in ordine.
 *
 * Testo libero di proposito: il periodo di un preventivo è una promessa
 * commerciale ("entro 3 settimane dall'avvio"), non una data da calendario.
 * Una riga a metà resta in pagina ma non viene salvata — lo schema pretende
 * entrambi i campi.
 */
export function TimelineEditor({
  items,
  disabled,
  onChange,
}: {
  items: TimelineRowState[];
  disabled: boolean;
  /** Updater sull'elenco corrente, come in `PhaseListEditor` (stessa ragione). */
  onChange: (
    update: (prev: TimelineRowState[]) => TimelineRowState[],
    immediate?: boolean,
  ) => void;
}) {
  const fieldId = useId();

  function patchRow(key: string, values: Partial<TimelineRowState>) {
    onChange((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ...values } : item)),
    );
  }

  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <EmptyState title="Nessuna tempistica" hint="Aggiungi le tappe principali (es. «Avvio» → «Settimana 1»)." />
      ) : null}

      <ul className="space-y-2">
        {items.map((item, index) => {
          const incomplete = !item.label.trim() || !item.period.trim();
          return (
            <li key={item.key} className="space-y-1">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor={`${fieldId}-${item.key}-label`} className="text-xs">
                    Tappa
                  </Label>
                  <Input
                    id={`${fieldId}-${item.key}-label`}
                    value={item.label}
                    disabled={disabled}
                    placeholder="Es. Analisi e progettazione"
                    onChange={(e) => patchRow(item.key, { label: e.target.value })}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor={`${fieldId}-${item.key}-period`} className="text-xs">
                    Periodo
                  </Label>
                  <Input
                    id={`${fieldId}-${item.key}-period`}
                    value={item.period}
                    disabled={disabled}
                    placeholder="Es. Settimane 1-2"
                    onChange={(e) => patchRow(item.key, { period: e.target.value })}
                  />
                </div>
                <div className="flex items-center gap-1 pb-0.5">
                  <ReorderButtons
                    label={`tappa ${index + 1}`}
                    index={index}
                    count={items.length}
                    disabled={disabled}
                    onMove={(delta) =>
                      onChange((prev) => moveBy(prev, index, delta), true)
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={`Elimina tappa ${index + 1}`}
                    onClick={() =>
                      onChange(
                        (prev) => prev.filter((row) => row.key !== item.key),
                        true,
                      )
                    }
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
              {incomplete ? (
                <p className="text-xs text-muted-foreground">
                  Tappa e periodo sono entrambi necessari perché la riga entri nel
                  documento.
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || items.length >= MAX_TIMELINE_ITEMS}
        onClick={() => onChange((prev) => [...prev, emptyTimelineRow()], true)}
      >
        <Plus className="size-4" />
        Aggiungi tappa
      </Button>
      {items.length >= MAX_TIMELINE_ITEMS ? (
        <p className="text-xs text-muted-foreground">
          Massimo {MAX_TIMELINE_ITEMS} tappe.
        </p>
      ) : null}
    </div>
  );
}
