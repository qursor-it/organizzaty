"use client";

import type { ReactNode } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Columns3,
  Italic,
  PaintBucket,
  Redo2,
  RemoveFormatting,
  Rows3,
  Sigma,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SHEET_FUNCTIONS } from "@/lib/sheet/sheet-functions";
import type { SheetAlign, SheetNumberFormat, SheetStyle } from "@/lib/sheet/sheet-model";
import { cn } from "@/lib/utils";

export const SHEET_FORMAT_LABELS: Record<SheetNumberFormat, string> = {
  general: "Automatico",
  integer: "Numero (1.235)",
  decimal2: "Numero (1.234,50)",
  eur: "Euro (1.234,50 €)",
  percent: "Percentuale (12,5%)",
  date: "Data (16/10/2026)",
};

/** Colori del testo: scuri abbastanza da leggersi anche sugli sfondi chiari della palette. */
const TEXT_COLORS = ["#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#2563eb", "#7c3aed", "#db2777", "#6b7280"];
/** Sfondi chiari: sopra, il testo senza colore diventa scuro (vedi sheet-grid.tsx). */
const FILL_COLORS = ["#fee2e2", "#ffedd5", "#fef9c3", "#dcfce7", "#dbeafe", "#ede9fe", "#fce7f3", "#e5e7eb"];

export interface SheetStructureActions {
  insertRows: (where: "above" | "below") => void;
  deleteRows: () => void;
  insertCols: (where: "left" | "right") => void;
  deleteCols: () => void;
}

/** Voci per righe e colonne: le usano la barra e il menu del tasto destro. */
export function SheetStructureItems({
  actions,
  only,
}: {
  actions: SheetStructureActions;
  only?: "rows" | "cols";
}) {
  return (
    <>
      {only !== "cols" ? (
        <>
          <DropdownMenuItem onSelect={() => actions.insertRows("above")}>Inserisci riga sopra</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.insertRows("below")}>Inserisci riga sotto</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={actions.deleteRows}>
            Elimina righe selezionate
          </DropdownMenuItem>
        </>
      ) : null}
      {only === undefined ? <DropdownMenuSeparator /> : null}
      {only !== "rows" ? (
        <>
          <DropdownMenuItem onSelect={() => actions.insertCols("left")}>Inserisci colonna a sinistra</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.insertCols("right")}>Inserisci colonna a destra</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={actions.deleteCols}>
            Elimina colonne selezionate
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Il focus deve restare sulla griglia: la selezione non si perde e le
      // scorciatoie da tastiera continuano a funzionare dopo il clic.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("size-7", active && "bg-muted text-foreground")}
    >
      {children}
    </Button>
  );
}

function ColorPicker({
  label,
  icon,
  colors,
  current,
  onPick,
}: {
  label: string;
  icon: ReactNode;
  colors: string[];
  current: string | undefined;
  onPick: (color: string | undefined) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title={label}
          onMouseDown={(e) => e.preventDefault()}
          className="relative size-7"
        >
          {icon}
          <span
            className="absolute inset-x-1.5 bottom-1 h-0.5 rounded-full"
            style={{ background: current ?? "transparent" }}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="grid grid-cols-4 gap-1.5">
          {colors.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              onClick={() => onPick(color)}
              className={cn(
                "size-6 rounded border",
                current === color && "ring-2 ring-ring ring-offset-1",
              )}
              style={{ background: color }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => onPick(undefined)}
          className="mt-2 w-full rounded px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted"
        >
          Nessun colore
        </button>
      </PopoverContent>
    </Popover>
  );
}

export function SheetToolbar({
  style,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onStyle,
  onClearStyle,
  structure,
}: {
  /** Formattazione della cella attiva (per lo stato dei pulsanti). */
  style: SheetStyle | undefined;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Modifica alla selezione; un campo undefined lo toglie. */
  onStyle: (patch: Partial<Record<keyof SheetStyle, unknown>>) => void;
  onClearStyle: () => void;
  structure: SheetStructureActions;
}) {
  const align = style?.align;
  const setAlign = (value: SheetAlign) => onStyle({ align: align === value ? undefined : value });

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b px-2 py-1">
      <ToolButton label="Annulla (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>
        <Undo2 className="size-4" />
      </ToolButton>
      <ToolButton label="Ripeti (Ctrl+Y)" disabled={!canRedo} onClick={onRedo}>
        <Redo2 className="size-4" />
      </ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />

      <select
        aria-label="Formato numero"
        value={style?.format ?? "general"}
        onChange={(e) => onStyle({ format: e.target.value === "general" ? undefined : e.target.value })}
        className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs"
      >
        {Object.entries(SHEET_FORMAT_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <span className="mx-1 h-5 w-px bg-border" />

      <ToolButton label="Grassetto (Ctrl+B)" active={style?.bold} onClick={() => onStyle({ bold: style?.bold ? undefined : true })}>
        <Bold className="size-4" />
      </ToolButton>
      <ToolButton label="Corsivo (Ctrl+I)" active={style?.italic} onClick={() => onStyle({ italic: style?.italic ? undefined : true })}>
        <Italic className="size-4" />
      </ToolButton>
      <ColorPicker
        label="Colore testo"
        icon={<Baseline className="size-4" />}
        colors={TEXT_COLORS}
        current={style?.color}
        onPick={(color) => onStyle({ color })}
      />
      <ColorPicker
        label="Colore sfondo"
        icon={<PaintBucket className="size-4" />}
        colors={FILL_COLORS}
        current={style?.bg}
        onPick={(bg) => onStyle({ bg })}
      />
      <span className="mx-1 h-5 w-px bg-border" />

      <ToolButton label="Allinea a sinistra" active={align === "left"} onClick={() => setAlign("left")}>
        <AlignLeft className="size-4" />
      </ToolButton>
      <ToolButton label="Centra" active={align === "center"} onClick={() => setAlign("center")}>
        <AlignCenter className="size-4" />
      </ToolButton>
      <ToolButton label="Allinea a destra" active={align === "right"} onClick={() => setAlign("right")}>
        <AlignRight className="size-4" />
      </ToolButton>
      <ToolButton label="Togli formattazione" onClick={onClearStyle}>
        <RemoveFormatting className="size-4" />
      </ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onMouseDown={(e) => e.preventDefault()}>
            <Rows3 className="size-3.5" />
            <Columns3 className="size-3.5" />
            Righe e colonne
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
          <SheetStructureItems actions={structure} />
        </DropdownMenuContent>
      </DropdownMenu>

      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-7 gap-1 px-2 text-xs" onMouseDown={(e) => e.preventDefault()}>
            <Sigma className="size-3.5" />
            Funzioni
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="max-h-[60dvh] w-80 overflow-y-auto p-0">
          <div className="border-b px-3 py-2 text-xs text-muted-foreground">
            Le formule iniziano con <code>=</code>. Separa gli argomenti con <code>;</code> e usa la
            virgola per i decimali. Esempio: <code>=SOMMA(B2:B10)</code>
          </div>
          <ul className="divide-y text-xs">
            {SHEET_FUNCTIONS.map((fn) => (
              <li key={fn.it} className="px-3 py-1.5">
                <div className="font-mono font-medium">{fn.syntax}</div>
                <div className="text-muted-foreground">
                  {fn.description}
                  {fn.en !== fn.it ? <span className="ml-1 opacity-70">({fn.en})</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}
