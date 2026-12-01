"use client";

import { useEffect, useState } from "react";

/**
 * True mentre Ctrl (Windows/Linux) o Cmd (Mac) è tenuto premuto — usato per
 * mostrare il cursore a manina sui link dell'editor solo quando il click
 * aprirebbe davvero il link (v. `CtrlClickLink` in ctrl-click-link.ts): senza
 * questo, l'area editor ha `cursor-text` ovunque (il click semplice posiziona
 * solo il cursore) e il link non comunica di essere cliccabile col
 * modificatore giù.
 *
 * Si azzera anche al blur della finestra: un alt-tab con Ctrl ancora giù dal
 * punto di vista del sistema operativo non farebbe mai arrivare il keyup al
 * browser, lasciando altrimenti il pointer "incollato".
 */
export function useCtrlKeyHeld(): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    function isModifierKey(e: KeyboardEvent) {
      return e.key === "Control" || e.key === "Meta";
    }
    function onKeyDown(e: KeyboardEvent) {
      if (isModifierKey(e)) setHeld(true);
    }
    function onKeyUp(e: KeyboardEvent) {
      if (isModifierKey(e)) setHeld(false);
    }
    function onBlur() {
      setHeld(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  return held;
}
