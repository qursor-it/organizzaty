import type { Theme } from "@/generated/prisma/client";

export interface ResolveThemeParams {
  /** L'utente è autenticato? Per i non autenticati il tema è sempre "system". */
  isAuthenticated: boolean;
  /** Preferenza salvata sul profilo utente (null = usa default applicazione). */
  userPreferred?: Theme | null;
  /** Default globale (AppSettings.defaultTheme). */
  appDefault?: Theme | null;
}

/**
 * Risoluzione del tema effettivo (helper puro, niente DB/UI).
 *
 * Priorità per utente autenticato:
 *   1. preferenza utente (se valorizzata)
 *   2. AppSettings.defaultTheme
 *   3. "system"
 *
 * Utente non autenticato: sempre "system".
 */
export function resolveTheme(params: ResolveThemeParams): Theme {
  if (!params.isAuthenticated) return "system";
  return params.userPreferred ?? params.appDefault ?? "system";
}
