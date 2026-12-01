import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canManageTags, canReadTags } from "./tag.permissions";

/**
 * Wrapper sottili su hasModuleAccess (l'ordinamento dei livelli è coperto da
 * access-control/core.test.ts): qui si verifica l'AGGANCIO — modulo e livello
 * esatti — più le due regole proprie di questo modulo: il default member è
 * "read" (a differenza dei moduli economici) e un "none" esplicito vince.
 */
function member(level: ModuleAccessLevel, module = "tags"): AuthUser {
  return { id: "m1", role: Role.member, isActive: true, moduleAccess: { [module]: level } };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("aggancio dei permessi del modulo tags", () => {
  it("canManageTags richiede 'manage' sul modulo giusto: 'write' o un altro modulo non bastano", () => {
    expect(canManageTags(member("manage"))).toBe(true);
    expect(canManageTags(member("write"))).toBe(false);
    expect(canManageTags(member("manage", "clients"))).toBe(false);
  });

  // Niente caso "altro modulo" qui: senza voce esplicita su tags vale il
  // default member = 'read' (verificato sotto), quindi leggerebbe comunque.
  it("canReadTags scatta già a 'read'; un 'none' esplicito lo spegne", () => {
    expect(canReadTags(member("read"))).toBe(true);
    expect(canReadTags(member("none"))).toBe(false);
  });

  it("owner passa sempre, un utente disattivato mai (owner incluso)", () => {
    expect(canManageTags(owner)).toBe(true);
    expect(canManageTags({ ...owner, isActive: false })).toBe(false);
    expect(canReadTags({ ...member("manage"), isActive: false })).toBe(false);
  });
});

describe("regole del default", () => {
  it("un member senza override legge i tag (default del modulo = 'read')", () => {
    expect(canReadTags({ id: "m1", role: Role.member, isActive: true })).toBe(true);
  });

  it("un 'none' esplicito vince sul default e sui permessi di altri moduli", () => {
    expect(
      canReadTags({
        id: "m1",
        role: Role.member,
        isActive: true,
        moduleAccess: { tags: "none", clients: "manage" },
      }),
    ).toBe(false);
  });
});
