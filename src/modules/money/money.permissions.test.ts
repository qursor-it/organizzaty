import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canManageMoney, canReadMoney } from "./money.permissions";

/**
 * Wrapper sottili su hasModuleAccess (l'ordinamento dei livelli è coperto da
 * access-control/core.test.ts): qui si verifica solo l'AGGANCIO — modulo
 * giusto e livello giusto. Un refuso su una delle due costanti aprirebbe il
 * modulo senza che nessun altro test se ne accorga.
 */
function member(level: ModuleAccessLevel, module = "money"): AuthUser {
  return { id: "m1", role: Role.member, isActive: true, moduleAccess: { [module]: level } };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("aggancio dei permessi del modulo money", () => {
  it("canManageMoney richiede 'manage' sul modulo giusto: 'write' o un altro modulo non bastano", () => {
    expect(canManageMoney(member("manage"))).toBe(true);
    expect(canManageMoney(member("write"))).toBe(false);
    expect(canManageMoney(member("manage", "invoices"))).toBe(false);
  });

  it("canReadMoney scatta già a 'read', sempre solo sul modulo giusto", () => {
    expect(canReadMoney(member("read"))).toBe(true);
    expect(canReadMoney(member("none"))).toBe(false);
    expect(canReadMoney(member("manage", "invoices"))).toBe(false);
  });

  it("owner passa sempre, un utente disattivato mai (owner incluso)", () => {
    expect(canManageMoney(owner)).toBe(true);
    expect(canManageMoney({ ...owner, isActive: false })).toBe(false);
    expect(canReadMoney({ ...member("manage"), isActive: false })).toBe(false);
  });
});
