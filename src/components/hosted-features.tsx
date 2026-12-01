"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Funzioni del servizio ospitato lette dal server (`hasFeature`) e passate ai
 * componenti client: il browser non vede le variabili d'ambiente.
 */
export type HostedFeatures = Partial<Record<"planLimits" | "billing" | "supportAccess", boolean>>;

const HostedFeaturesContext = createContext<HostedFeatures>({});

export function HostedFeaturesProvider(props: { value: HostedFeatures; children: ReactNode }) {
  return <HostedFeaturesContext.Provider value={props.value}>{props.children}</HostedFeaturesContext.Provider>;
}

/** `false` anche se il provider manca: nel dubbio la funzione resta spenta. */
export function useHostedFeature(key: keyof HostedFeatures): boolean {
  return useContext(HostedFeaturesContext)[key] === true;
}
