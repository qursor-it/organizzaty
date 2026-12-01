"use client";

import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Coppia di pulsanti "su"/"giù" per riordinare una lista dell'editor.
 *
 * Il drag & drop è una scorciatoia per il mouse: queste frecce sono l'unico
 * modo che funziona anche da tastiera e con un lettore di schermo, quindi ci
 * sono sempre — anche dove la riga è trascinabile.
 */
export function ReorderButtons({
  label,
  index,
  count,
  disabled,
  onMove,
}: {
  /** Nome della riga nell'etichetta accessibile (es. "fase 2"). */
  label: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (delta: -1 | 1) => void;
}) {
  const suRef = useRef<HTMLButtonElement>(null);
  const giuRef = useRef<HTMLButtonElement>(null);
  /** Direzione dell'ultimo spostamento chiesto, finché non si è ridato il fuoco. */
  const spostamentoRef = useRef<-1 | 1 | null>(null);

  /**
   * Il fuoco resta dove l'utente lo ha messo.
   *
   * Riordinare rimette in fila i nodi della lista, e spostare un elemento nel
   * DOM equivale a rimuoverlo e reinserirlo: il browser toglie il fuoco a
   * quello che stava dentro. Da tastiera significherebbe tornare a inizio
   * pagina a ogni pressione, invece di poter premere "su" tre volte di fila.
   * Quando il pulsante appena premuto diventa disabilitato (riga arrivata in
   * cima o in fondo) il fuoco passa al gemello, che è ancora attivo.
   */
  useEffect(() => {
    const delta = spostamentoRef.current;
    if (delta === null) return;
    spostamentoRef.current = null;
    const premuto = delta === -1 ? suRef.current : giuRef.current;
    const gemello = delta === -1 ? giuRef.current : suRef.current;
    const destinazione = premuto && !premuto.disabled ? premuto : gemello;
    destinazione?.focus();
  });

  function sposta(delta: -1 | 1) {
    spostamentoRef.current = delta;
    onMove(delta);
  }

  return (
    <>
      <Button
        ref={suRef}
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled || index === 0}
        aria-label={`Sposta ${label} su`}
        onClick={() => sposta(-1)}
      >
        <ChevronUp className="size-4" />
      </Button>
      <Button
        ref={giuRef}
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled || index >= count - 1}
        aria-label={`Sposta ${label} giù`}
        onClick={() => sposta(1)}
      >
        <ChevronDown className="size-4" />
      </Button>
    </>
  );
}
