import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canManagePayments, canReadPayments } from "./payment.permissions";

/**
 * Wrapper sottili su hasModuleAccess (l'ordinamento dei livelli è coperto da
 * access-control/core.test.ts): qui si verifica solo l'AGGANCIO — modulo
 * giusto e livello giusto. Un refuso su una delle due costanti aprirebbe il
 * modulo senza che nessun altro test se ne accorga.
 */
function member(level: ModuleAccessLevel, module = "payments"): AuthUser {
  return { id: "m1", role: Role.member, isActive: true, moduleAccess: { [module]: level } };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("aggancio dei permessi del modulo payments", () => {
  it("canManagePayments richiede 'manage' sul modulo giusto: 'write' o un altro modulo non bastano", () => {
    expect(canManagePayments(member("manage"))).toBe(true);
    expect(canManagePayments(member("write"))).toBe(false);
    expect(canManagePayments(member("manage", "invoices"))).toBe(false);
  });

  it("canReadPayments scatta già a 'read', sempre solo sul modulo giusto", () => {
    expect(canReadPayments(member("read"))).toBe(true);
    expect(canReadPayments(member("none"))).toBe(false);
    expect(canReadPayments(member("manage", "invoices"))).toBe(false);
  });

  it("owner passa sempre, un utente disattivato mai (owner incluso)", () => {
    expect(canManagePayments(owner)).toBe(true);
    expect(canManagePayments({ ...owner, isActive: false })).toBe(false);
    expect(canReadPayments({ ...member("manage"), isActive: false })).toBe(false);
  });
});
