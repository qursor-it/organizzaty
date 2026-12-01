import type { ModuleAccessLevel, Role } from "@/generated/prisma/client";
import { DEFAULT_MODULE_ACCESS } from "./defaults";
import { MODULE_KEYS, type ModuleKey } from "./modules";

export interface ModuleAccessRow {
  membershipId: string;
  module: ModuleKey;
  level: ModuleAccessLevel;
}

/**
 * Calcola le righe UserModuleAccess mancanti per ogni membership non-owner:
 * una per modulo in MODULE_KEYS, col livello di default per il suo ruolo, a
 * meno che non esista già una riga per quella coppia (membershipId, module).
 * In quel caso non viene toccata, per non sovrascrivere grant personalizzati.
 *
 * Pura, senza I/O: usata sia dallo script di backfill (scripts/
 * seed-module-access.ts) sia dai relativi test.
 */
export function computeMissingModuleAccessRows(
  memberships: { id: string; role: Exclude<Role, "owner"> }[],
  existing: { membershipId: string; module: string }[],
): ModuleAccessRow[] {
  const existingKeys = new Set(existing.map((r) => `${r.membershipId}:${r.module}`));

  return memberships.flatMap((membership) => {
    const roleKey = membership.role === "admin" ? "admin" : "member";
    return MODULE_KEYS.filter((module) => !existingKeys.has(`${membership.id}:${module}`)).map(
      (module): ModuleAccessRow => ({
        membershipId: membership.id,
        module,
        level: DEFAULT_MODULE_ACCESS[module][roleKey],
      }),
    );
  });
}
