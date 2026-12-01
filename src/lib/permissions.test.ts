import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  type AuthUser,
  hasModuleAccess,
  requireActiveUser,
  requirePermission,
} from "@/lib/permissions";
import { PermissionDeniedError, UnauthorizedError } from "@/lib/errors";

const owner: AuthUser = { id: "u_owner", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "u_admin", role: Role.admin, isActive: true };
const member: AuthUser = { id: "u_member", role: Role.member, isActive: true };

describe("permessi base", () => {
  it("owner bypassa sempre, indipendentemente dal modulo", () => {
    expect(hasModuleAccess(owner, "users", "manage")).toBe(true);
    expect(hasModuleAccess(owner, "money", "manage")).toBe(true);
  });

  it("admin gestisce dati economici (default), ma non gli utenti oltre 'write'", () => {
    expect(hasModuleAccess(admin, "money", "manage")).toBe(true);
    expect(hasModuleAccess(admin, "users", "manage")).toBe(false);
    expect(hasModuleAccess(admin, "users", "write")).toBe(true);
  });

  it("member non gestisce dati economici né utenti di default", () => {
    expect(hasModuleAccess(member, "money", "read")).toBe(false);
    expect(hasModuleAccess(member, "users", "read")).toBe(false);
  });

  it("utente non autenticato viene rifiutato", () => {
    expect(() => requireActiveUser(null)).toThrow(UnauthorizedError);
  });

  it("utente disattivato non accede", () => {
    expect(() => requireActiveUser({ ...member, isActive: false })).toThrow(
      UnauthorizedError,
    );
  });

  it("requirePermission lancia quando non consentito", () => {
    expect(() => requirePermission(false)).toThrow(PermissionDeniedError);
    expect(() => requirePermission(true)).not.toThrow();
  });
});
