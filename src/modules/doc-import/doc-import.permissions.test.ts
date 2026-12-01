import { describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canImportDocuments } from "./doc-import.permissions";

/**
 * Solo l'aggancio a `hasModuleAccess` (regola 5): la matrice dei livelli è
 * già provata in src/lib/access-control. Qui conta la regola propria del
 * modulo — l'import scrive task E note, quindi servono entrambi.
 */
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

describe("canImportDocuments", () => {
  it("il default member ('write' su task e note) importa", () => {
    expect(canImportDocuments(member)).toBe(true);
  });

  it("basta un 'read' su uno dei due moduli per negare l'import", () => {
    expect(canImportDocuments({ ...member, moduleAccess: { notes: "read" } })).toBe(false);
    expect(canImportDocuments({ ...member, moduleAccess: { tasks: "read" } })).toBe(false);
  });

  it("owner sempre, utente disattivato mai", () => {
    const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
    expect(canImportDocuments(owner)).toBe(true);
    expect(canImportDocuments({ ...owner, isActive: false })).toBe(false);
  });
});
