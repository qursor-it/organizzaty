import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/access-control/core";

let counter = 0;

export function createUser(overrides: Partial<AuthUser> = {}): AuthUser {
  counter++;
  return {
    id: `user-${counter}`,
    role: Role.member,
    isActive: true,
    ...overrides,
  };
}

export function createOwner(overrides: Partial<AuthUser> = {}): AuthUser {
  return createUser({ role: Role.owner, ...overrides });
}

export function createAdmin(overrides: Partial<AuthUser> = {}): AuthUser {
  return createUser({ role: Role.admin, ...overrides });
}

export function createMember(overrides: Partial<AuthUser> = {}): AuthUser {
  return createUser({ role: Role.member, ...overrides });
}

export function createInactiveUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return createUser({ isActive: false, ...overrides });
}
