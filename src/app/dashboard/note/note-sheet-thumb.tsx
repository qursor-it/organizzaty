"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

const THUMB_ROWS = 4;
const THUMB_COLS = 4;

/**
 * Miniatura di una nota SHEET: le prime righe e colonne dell'area usata, con
 * i valori calcolati. Il motore delle formule (con formulajs) si carica solo
 * qui, in un chunk a parte: la bacheca delle note non lo paga se non mostra
 * nessun foglio.
 */
export function SheetThumb({ content, className }: { content: string; className?: string }) {
  const [grid, setGrid] = useState<string[][] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([import("@/lib/sheet/sheet-text"), import("@/lib/sheet/sheet-model")]).then(
      ([text, model]) => {
        if (cancelled) return;
        const full = text.sheetDisplayGrid(model.parseSheetContent(content));
        setGrid(full.slice(0, THUMB_ROWS).map((row) => row.slice(0, THUMB_COLS)));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [content]);

  if (grid !== null && grid.length === 0) {
    return (
      <div className={cn("flex items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground", className)}>
        Foglio vuoto
      </div>
    );
  }

  return (
    <div className={cn("overflow-hidden rounded-md border bg-background", className)} aria-hidden>
      <table className="w-full table-fixed border-collapse text-[10px] leading-tight">
        <tbody>
          {(grid ?? Array.from({ length: THUMB_ROWS }, () => Array<string>(THUMB_COLS).fill(""))).map((row, r) => (
            <tr key={r}>
              {row.map((value, c) => (
                <td key={c} className="truncate border-b border-r px-1 py-0.5 text-muted-foreground">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
