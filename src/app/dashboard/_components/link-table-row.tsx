"use client";

import type { ComponentProps, MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** Controlli interni che gestiscono il click da soli: non aprono la riga. */
const INTERACTIVE = "a, button, input, select, textarea, label, [role=checkbox], [role=menuitem]";

/**
 * True se il click su una riga/card deve aprirne il dettaglio: no click su
 * controlli interni, no click risaliti da portali (menu, dialog) attraverso
 * l'albero React, no trascinamento per selezionare testo.
 */
export function isRowOpenClick(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement;
  if (!e.currentTarget.contains(target)) return false;
  if (target.closest(INTERACTIVE)) return false;
  return !window.getSelection()?.toString();
}

/**
 * Riga di tabella cliccabile per intero: apre `href` come il link principale
 * della riga (che resta, per tastiera e apertura in nuova scheda). Checkbox,
 * menu "…" e altri controlli non aprono la riga, né lo fanno i click dentro
 * portali (menu, dialog) che React farebbe risalire fin qui.
 */
export function LinkTableRow({
  href,
  className,
  ...props
}: ComponentProps<typeof TableRow> & { href: string }) {
  const router = useRouter();

  function open(e: MouseEvent<HTMLTableRowElement>) {
    if (!isRowOpenClick(e)) return;
    if (e.metaKey || e.ctrlKey) window.open(href, "_blank");
    else router.push(href);
  }

  return (
    <TableRow
      {...props}
      onClick={open}
      // Prefetch solo della riga puntata: farlo su tutte costerebbe un render
      // server per righe che quasi nessuno aprirà.
      onMouseEnter={() => router.prefetch(href)}
      className={cn(className, "cursor-pointer hover:bg-muted/40")}
    />
  );
}
