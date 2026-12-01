"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatEur } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Sezione «Accantonamento tasse» dei form d'incasso: percentuale, conto di
 * riserva ed eventuale inclusione della marca da bollo. Manda al server i
 * campi `taxPercent`, `taxAccountId` e `includeMarcaDaBollo`; cosa farne
 * (quanto spostare, e se) lo decide il service. Il conto parte preselezionato
 * sul primo il cui nome contiene «tass», se c'è.
 */
export function TaxSetAsideFields({
  accounts,
  marcaDaBolloAmount = 0,
  idPrefix = "tax",
  className,
}: {
  accounts: { id: string; name: string }[];
  /** Marca da bollo della fattura: > 0 mostra la casella per includerla nella base. */
  marcaDaBolloAmount?: number;
  /** Distingue gli id quando due form convivono nella pagina. */
  idPrefix?: string;
  className?: string;
}) {
  const defaultAccount = accounts.find((a) => a.name.toLowerCase().includes("tass"));
  return (
    <div className={cn("space-y-3 rounded-lg border p-3", className)}>
      <p className="text-sm font-medium">
        Accantonamento tasse <span className="font-normal text-muted-foreground">(opzionale)</span>
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-percent`}>Percentuale %</Label>
          <Input
            id={`${idPrefix}-percent`}
            name="taxPercent"
            type="number"
            inputMode="decimal"
            min="0"
            max="100"
            step="0.5"
            placeholder="es. 15"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-account`}>Conto riserva tasse</Label>
          <Select name="taxAccountId" defaultValue={defaultAccount?.id}>
            <SelectTrigger id={`${idPrefix}-account`} className="w-full">
              <SelectValue placeholder="Conto…" />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {marcaDaBolloAmount > 0 ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="includeMarcaDaBollo" value="1" className="h-4 w-4" />
          <span className="text-muted-foreground">
            Includi marca da bollo ({formatEur(marcaDaBolloAmount)}) nella base imponibile
          </span>
        </label>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Se impostato, sposta la percentuale dell&apos;incassato dal conto di accredito al conto tasse.
        {marcaDaBolloAmount > 0
          ? " La marca da bollo è esclusa dal calcolo salvo selezione."
          : ""}
      </p>
    </div>
  );
}
