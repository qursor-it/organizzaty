/**
 * Funzioni del servizio ospitato da Qursor: piani e limiti, abbonamento,
 * accesso del supporto. Un'installazione fatta da se' le ha
 * spente; il servizio ospitato da Qursor le accende con ORGANIZZATY_HOSTED=true.
 * La variabile si legge a ogni chiamata, non all'import.
 *
 * I componenti client leggono HostedFeaturesProvider. Il sidecar usa questo modulo fuori da Next.
 */
export type Feature = "planLimits" | "billing" | "supportAccess";

export function hasFeature(_feature: Feature): boolean {
  return process.env.ORGANIZZATY_HOSTED === "true";
}
