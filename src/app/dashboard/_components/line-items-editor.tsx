"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatEur } from "@/lib/format";

export interface LineRow {
  title: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
}

const EMPTY_ROW: LineRow = {
  title: "",
  quantity: 1,
  unitPrice: 0,
  discountAmount: 0,
};

/**
 * Editor condiviso delle righe di preventivi e fatture. Gestisce lo stato
 * delle righe e serializza in un input nascosto `lines` (JSON). Su desktop
 * è una tabella compatta (una riga per articolo, come un foglio di calcolo);
 * su mobile diventa una serie di card etichettate, più comode da compilare
 * col touch.
 */
export function LineItemsEditor({
  initialRows,
  idPrefix = "line",
}: {
  initialRows: LineRow[];
  idPrefix?: string;
}) {
  const [rows, setRows] = useState<LineRow[]>(
    initialRows.length ? initialRows : [EMPTY_ROW],
  );

  const setRow = (i: number, patch: Partial<LineRow>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const addRow = () => setRows((rs) => [...rs, { ...EMPTY_ROW }]);
  const removeRow = (i: number) =>
    setRows((rs) => (rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs));

  const rowTotal = (r: LineRow) => r.quantity * r.unitPrice - r.discountAmount;
  const subtotal = rows.reduce((s, r) => s + rowTotal(r), 0);

  return (
    <div className="space-y-4">
      <input type="hidden" name="lines" value={JSON.stringify(rows)} />

      <div className="flex items-center justify-between">
        <Label>Righe</Label>
        <Button type="button" variant="outline" size="sm" onClick={addRow}>
          + Aggiungi riga
        </Button>
      </div>

      {/* Desktop: tabella compatta, una riga per articolo. */}
      <div className="hidden overflow-hidden rounded-lg border sm:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
              <th className="px-4 py-3 text-left font-medium">Descrizione</th>
              <th className="w-24 px-4 py-3 text-right font-medium">Qtà</th>
              <th className="w-28 px-4 py-3 text-right font-medium">Prezzo €</th>
              <th className="w-28 px-4 py-3 text-right font-medium">Sconto €</th>
              <th className="w-28 px-4 py-3 text-right font-medium">Totale</th>
              <th className="w-10 px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b last:border-b-0">
                <td className="px-4 py-3">
                  <Input
                    aria-label={`Descrizione riga ${i + 1}`}
                    placeholder="Es. Sviluppo sito web"
                    value={r.title}
                    onChange={(e) => setRow(i, { title: e.target.value })}
                    className="h-9"
                  />
                </td>
                <td className="px-4 py-3">
                  <Input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    aria-label={`Quantità riga ${i + 1}`}
                    value={r.quantity}
                    onChange={(e) => setRow(i, { quantity: Number(e.target.value) })}
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-9 text-right"
                  />
                </td>
                <td className="px-4 py-3">
                  <Input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    aria-label={`Prezzo unitario riga ${i + 1}`}
                    value={r.unitPrice}
                    onChange={(e) => setRow(i, { unitPrice: Number(e.target.value) })}
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-9 text-right"
                  />
                </td>
                <td className="px-4 py-3">
                  <Input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    aria-label={`Sconto riga ${i + 1}`}
                    value={r.discountAmount}
                    onChange={(e) => setRow(i, { discountAmount: Number(e.target.value) })}
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-9 text-right"
                  />
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                  {formatEur(rowTotal(r))}
                </td>
                <td className="px-3 py-3 text-right">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => removeRow(i)}
                    disabled={rows.length === 1}
                    aria-label={`Rimuovi riga ${i + 1}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: card per riga, più comode da compilare col touch. */}
      <div className="space-y-4 sm:hidden">
        {rows.map((r, i) => (
          <div key={i} className="space-y-4 rounded-lg border p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-muted-foreground">
                Riga {i + 1}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeRow(i)}
                disabled={rows.length === 1}
              >
                Rimuovi
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-title-${i}`} className="text-xs text-muted-foreground">
                Descrizione
              </Label>
              <Textarea
                id={`${idPrefix}-title-${i}`}
                placeholder="Es. Sviluppo sito web"
                value={r.title}
                onChange={(e) => setRow(i, { title: e.target.value })}
                rows={2}
              />
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-qty-${i}`} className="text-xs text-muted-foreground">
                  Quantità
                </Label>
                <Input
                  id={`${idPrefix}-qty-${i}`}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={r.quantity}
                  onChange={(e) => setRow(i, { quantity: Number(e.target.value) })}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-price-${i}`} className="text-xs text-muted-foreground">
                  Prezzo unitario €
                </Label>
                <Input
                  id={`${idPrefix}-price-${i}`}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={r.unitPrice}
                  onChange={(e) => setRow(i, { unitPrice: Number(e.target.value) })}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-disc-${i}`} className="text-xs text-muted-foreground">
                  Sconto riga €
                </Label>
                <Input
                  id={`${idPrefix}-disc-${i}`}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={r.discountAmount}
                  onChange={(e) => setRow(i, { discountAmount: Number(e.target.value) })}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
            </div>

            <div className="text-right text-sm text-muted-foreground">
              Totale riga: {formatEur(rowTotal(r))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end text-sm font-medium">
        Imponibile righe: {formatEur(subtotal)}
      </div>
    </div>
  );
}
