"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/**
 * Riga "switch" col design system: etichetta (+ sotto-riga opzionale) a
 * sinistra, Switch a destra. Estratta da event-dialog.tsx per essere
 * riusata anche dai form delle proposte di call ("Condividi con un link
 * esterno"), nessun cambio di comportamento.
 */
export function SwitchRow({
  id,
  name,
  label,
  sublabel,
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  title,
}: {
  id: string;
  name?: string;
  label: string;
  sublabel?: string;
  /** Omesso (insieme a onCheckedChange) → switch non controllato, come una
   * checkbox nativa: solo `defaultChecked` + partecipazione al form via `name`. */
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Ragione mostrata al passaggio del mouse (es. sola lettura). */
  title?: string;
}) {
  return (
    <div title={title} className="flex items-center justify-between gap-3">
      <div>
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        {sublabel ? <p className="mt-0.5 text-xs text-muted-foreground">{sublabel}</p> : null}
      </div>
      <Switch
        id={id}
        name={name}
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </div>
  );
}
