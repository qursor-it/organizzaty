import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { canCreateWorkspace, canDeleteWorkspace, canEditWorkspace } from "./workspace.permissions";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };
const creator: AuthUser = { id: "m1", role: Role.member, isActive: true };
const other: AuthUser = { id: "m2", role: Role.member, isActive: true };

describe("canCreateWorkspace", () => {
  it("member ha livello write di default: può creare", () => {
    expect(canCreateWorkspace(creator)).toBe(true);
  });

  it("un member declassato a 'read' non può più creare", () => {
    const readOnly: AuthUser = { ...other, moduleAccess: { workspaces: "read" } };
    expect(canCreateWorkspace(readOnly)).toBe(false);
  });
});

describe("canEditWorkspace", () => {
  it("workspace pubblico: chiunque abbia 'write' può modificarlo", () => {
    const ws = { createdById: creator.id, isPrivate: false };
    expect(canEditWorkspace(other, ws)).toBe(true);
  });

  it("workspace privato: solo il creatore, se l'attore non ha 'manage'", () => {
    const ws = { createdById: creator.id, isPrivate: true };
    expect(canEditWorkspace(creator, ws)).toBe(true);
    expect(canEditWorkspace(other, ws)).toBe(false);
  });

  it("comportamento nuovo: chi ha 'manage' (owner/admin) vede/modifica anche un workspace privato altrui", () => {
    // Prima di questa modifica un workspace privato era inaccessibile anche a
    // owner/admin — è il cambio di comportamento intenzionale della feature.
    const ws = { createdById: creator.id, isPrivate: true };
    expect(canEditWorkspace(owner, ws)).toBe(true);
    expect(canEditWorkspace(admin, ws)).toBe(true);
  });
});

describe("canDeleteWorkspace", () => {
  it("il creatore può sempre eliminare il proprio workspace", () => {
    expect(canDeleteWorkspace(creator, { createdById: creator.id })).toBe(true);
  });

  it("chi ha 'manage' può eliminare il workspace di un altro utente", () => {
    expect(canDeleteWorkspace(owner, { createdById: creator.id })).toBe(true);
    expect(canDeleteWorkspace(admin, { createdById: creator.id })).toBe(true);
  });

  it("un altro member senza 'manage' non può eliminarlo", () => {
    expect(canDeleteWorkspace(other, { createdById: creator.id })).toBe(false);
  });
});
