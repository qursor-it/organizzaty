"use client";

import { useEffect, useRef } from "react";
import { isActionSuccess, type ActionToastState } from "./use-action-toast";

/**
 * Esegue `onSuccess` ogni volta che una server action va a buon fine.
 *
 * Esiste perché il modo naturale di scriverlo è sbagliato:
 *
 * ```ts
 * useEffect(() => {
 *   if (state.success) setOpen(false);
 * }, [state.success]);
 * ```
 *
 * `state.success` è il messaggio, ed è lo stesso a ogni salvataggio: la
 * dipendenza non cambia, l'effetto non riparte e dal secondo salvataggio in
 * poi il dialog resta aperto. Il dato appena salvato si aggiorna dietro, ma
 * chi guarda vede il form ancora lì e pensa che non sia successo niente.
 *
 * Qui il confronto è sull'**identità dello stato** (ogni invocazione ne
 * restituisce uno nuovo), come già fa `useActionToast` — che infatti il toast
 * lo mostra tutte le volte.
 */
export function useActionSuccess(
  state: ActionToastState | undefined,
  onSuccess: () => void,
): void {
  const last = useRef(state);
  // La callback è quasi sempre una freccia ricreata a ogni render: tenerla in
  // un ref evita di rilanciare l'effetto quando cambia solo lei.
  const callback = useRef(onSuccess);
  callback.current = onSuccess;

  useEffect(() => {
    if (!state || state === last.current) return;
    last.current = state;
    if (isActionSuccess(state)) callback.current();
  }, [state]);
}
