"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

/**
 * Stato restituito dalle server action (useActionState). Supporta le forme
 * usate nel progetto: `{ ok, message, error }` e `{ success, error }`.
 */
export interface ActionToastState {
  ok?: boolean;
  success?: string | boolean;
  message?: string;
  error?: string;
}

/**
 * True se lo stato rappresenta un esito positivo (nessun errore). Accetta
 * `unknown` perché `useFormAction` è generico sullo stato dell'azione.
 */
export function isActionSuccess(state: unknown): boolean {
  if (!state || typeof state !== "object") return false;
  const s = state as ActionToastState;
  if (s.error) return false;
  return s.ok === true || s.success === true || typeof s.success === "string";
}

/**
 * Mostra un toast quando lo stato di una server action cambia: errore in rosso,
 * successo in verde. Non emette nulla al primo render (stato iniziale).
 *
 * Convenzione dei form: la conferma passa solo dal toast (transitoria);
 * l'errore, se il form lo mostra già inline accanto al pulsante, resta solo lì
 * — `{ errors: false }` evita di ripeterlo nel toast.
 */
export function useActionToast(
  state: ActionToastState | undefined,
  fallbackSuccess = "Operazione completata",
  { errors = true }: { errors?: boolean } = {},
): void {
  const last = useRef(state);
  useEffect(() => {
    if (!state || state === last.current) return;
    last.current = state;
    if (state.error) {
      if (errors) toast.error(state.error);
      return;
    }
    if (isActionSuccess(state)) {
      const message =
        state.message ??
        (typeof state.success === "string" ? state.success : undefined);
      toast.success(message ?? fallbackSuccess);
    }
  }, [state, fallbackSuccess, errors]);
}
