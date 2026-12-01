"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useReadOnly } from "./read-only-context";

/**
 * Raggruppa i controlli di un pannello di modifica: in sola lettura il browser li disattiva tutti
 * (input, select, pulsanti) e il `title` dice perche'. Fuori dalla sola lettura e' un contenitore neutro.
 */
export function ReadOnlyFieldset({ children, className }: { children: ReactNode; className?: string }) {
  const { readOnly, reason } = useReadOnly();
  return (
    <fieldset
      disabled={readOnly}
      title={readOnly ? reason : undefined}
      data-read-only={readOnly ? "true" : undefined}
      className={cn("m-0 min-w-0 border-0 p-0", className)}
    >
      {children}
    </fieldset>
  );
}

/** Riga visibile che spiega perche' i controlli sono spenti; non compare fuori dalla sola lettura. */
export function ReadOnlyNotice({ className }: { className?: string }) {
  const { readOnly, reason } = useReadOnly();
  if (!readOnly) return null;
  return (
    <p role="note" className={cn("text-xs text-muted-foreground", className)}>
      {reason}
    </p>
  );
}
