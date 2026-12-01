import { type AuthUser, hasModuleAccess } from "@/lib/permissions";

/** Prospettiva soldi (read-only, dati economici): livello "read" sul modulo. */
export function canReadForecast(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "forecast", "read");
}
