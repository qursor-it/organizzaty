"use client";

import { useEffect, useMemo, useState } from "react";
import type * as Y from "yjs";
import { sheetFromDoc } from "@/lib/collab/sheet";
import { evaluateSheet } from "@/lib/sheet/sheet-engine";

/**
 * Foglio e valori calcolati del doc, aggiornati a ogni modifica (locale o
 * remota). Più transazioni nello stesso frame (un incolla grande è spezzato
 * in blocchi, vedi collab/sheet.ts) producono un solo ricalcolo.
 */
export function useSheetDoc(ydoc: Y.Doc) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let frame: number | null = null;
    const onUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        setVersion((v) => v + 1);
      });
    };
    ydoc.on("update", onUpdate);
    return () => {
      ydoc.off("update", onUpdate);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [ydoc]);

  // `version` è la dipendenza vera: il doc è sempre lo stesso oggetto.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sheet = useMemo(() => sheetFromDoc(ydoc), [ydoc, version]);
  const values = useMemo(() => evaluateSheet(sheet), [sheet]);
  return { sheet, values };
}
