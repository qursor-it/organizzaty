import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canManageFileShares, canReadFileShares } from "./file-share.permissions";

/**
 * Wrapper sottili su hasModuleAccess (l'ordinamento dei livelli è coperto da
 * access-control/core.test.ts): qui si verifica l'AGGANCIO — modulo e livello
 * esatti — più la regola propria del modulo: il default member è "read"
 * (le condivisioni si consultano, si creano solo con "manage").
 */
function member(level: ModuleAccessLevel, module = "file_shares"): AuthUser {
  return { id: "m1", role: Role.member, isActive: true, moduleAccess: { [module]: level } };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("aggancio dei permessi del modulo file_shares", () => {
  it("canManageFileShares richiede 'manage' sul modulo giusto: 'write' o un altro modulo non bastano", () => {
    expect(canManageFileShares(member("manage"))).toBe(true);
    expect(canManageFileShares(member("write"))).toBe(false);
    expect(canManageFileShares(member("manage", "attachments"))).toBe(false);
  });

  it("canReadFileShares scatta già a 'read'; un 'none' esplicito lo spegne", () => {
    expect(canReadFileShares(member("read"))).toBe(true);
    expect(canReadFileShares(member("none"))).toBe(false);
  });

  it("owner passa sempre, un utente disattivato mai (owner incluso)", () => {
    expect(canManageFileShares(owner)).toBe(true);
    expect(canManageFileShares({ ...owner, isActive: false })).toBe(false);
    expect(canReadFileShares({ ...member("manage"), isActive: false })).toBe(false);
  });
});
