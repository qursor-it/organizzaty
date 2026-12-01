"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Ragione mostrata sui controlli di scrittura disattivati nella sessione di supporto. */
export const READ_ONLY_REASON = "Sola lettura: sei in modalità supporto";

export type ReadOnlyState = { readOnly: boolean; reason: string };

const FREE: ReadOnlyState = { readOnly: false, reason: "" };
const LOCKED: ReadOnlyState = { readOnly: true, reason: READ_ONLY_REASON };

const ReadOnlyContext = createContext<ReadOnlyState>(FREE);

/**
 * Dice ai componenti client se la sessione e' di sola lettura (supporto). Comodita' di interfaccia:
 * i controlli di scrittura si mostrano spenti con la ragione. La garanzia resta lato server
 * (middleware, permessi dell'attore, RLS): questo contesto non protegge nulla.
 */
export function ReadOnlyProvider({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  return <ReadOnlyContext.Provider value={readOnly ? LOCKED : FREE}>{children}</ReadOnlyContext.Provider>;
}

export function useReadOnly(): ReadOnlyState {
  return useContext(ReadOnlyContext);
}
