"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { isActionSuccess } from "./use-action-toast";

/**
 * Wrapper di `useActionState` per le mutation con feedback "pending".
 *
 * Le pagine dell'app sono renderizzate dinamicamente (leggono i cookie via
 * `getCurrentUser`) e interrogano il DB con Prisma: non esiste Data Cache né
 * Full Route Cache di Next da invalidare. In questo contesto `revalidatePath`,
 * dentro una Server Action, ha come unico effetto pratico forzare il *re-render
 * della route nella risposta dell'azione* — ed è proprio quel re-render che
 * `useActionState` attende prima di azzerare `isPending`. Se è lento o si blocca
 * (dev/turbopack, latenza o contesa sul pool DB) il bottone resta su
 * "Salvataggio…" pur essendo la mutation già committata, finché non si ricarica
 * la pagina a mano.
 *
 * Fix strutturale: la Server Action NON chiama più `revalidatePath` (così il suo
 * `isPending` riflette solo la durata della mutation) e qui, al successo,
 * lanciamo `router.refresh()` per riallineare i dati — in una transition
 * separata che NON blocca il bottone.
 *
 * Il contratto è identico a `useActionState`: `[state, dispatch, isPending]`.
 */
export function useFormAction<State, Payload = FormData>(
  action: (state: Awaited<State>, payload: Payload) => State | Promise<State>,
  initialState: Awaited<State>,
): [
  state: Awaited<State>,
  dispatch: (payload: Payload) => void,
  isPending: boolean,
] {
  const router = useRouter();
  const [state, dispatch, isPending] = useActionState(action, initialState);
  const lastSeen = useRef(state);

  useEffect(() => {
    if (state === lastSeen.current) return;
    lastSeen.current = state;
    if (isActionSuccess(state)) router.refresh();
  }, [state, router]);

  return [state, dispatch, isPending];
}
