import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canManageExpenses, canReadExpenses } from "./expense.permissions";

/**
 * Wrapper sottili su hasModuleAccess (l'ordinamento dei livelli è coperto da
 * access-control/core.test.ts): qui si verifica solo l'AGGANCIO — modulo
 * giusto e livello giusto. Un refuso su una delle due costanti aprirebbe il
 * modulo senza che nessun altro test se ne accorga.
 */
function member(level: ModuleAccessLevel, module = "expenses"): AuthUser {
  return { id: "m1", role: Role.member, isActive: true, moduleAccess: { [module]: level } };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("aggancio dei permessi del modulo expenses", () => {
  it("canManageExpenses richiede 'manage' sul modulo giusto: 'write' o un altro modulo non bastano", () => {
    expect(canManageExpenses(member("manage"))).toBe(true);
    expect(canManageExpenses(member("write"))).toBe(false);
    expect(canManageExpenses(member("manage", "money"))).toBe(false);
  });

  it("canReadExpenses scatta già a 'read', sempre solo sul modulo giusto", () => {
    expect(canReadExpenses(member("read"))).toBe(true);
    expect(canReadExpenses(member("none"))).toBe(false);
    expect(canReadExpenses(member("manage", "money"))).toBe(false);
  });

  it("owner passa sempre, un utente disattivato mai (owner incluso)", () => {
    expect(canManageExpenses(owner)).toBe(true);
    expect(canManageExpenses({ ...owner, isActive: false })).toBe(false);
    expect(canReadExpenses({ ...member("manage"), isActive: false })).toBe(false);
  });
});
