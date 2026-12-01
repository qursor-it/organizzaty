import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { PermissionDeniedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * «Piano e consumi» sul database vero, con i ruoli: due aziende con override diversi non mescolano
 * i numeri, e un member non legge nulla.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { invalidateEntitlements } from "./subscription.entitlements";
import { invalidateStorageUsed } from "./subscription.storage";
import { getPlanUsage } from "./subscription.usage";

let A = "";
let B = "";
const ownerId = `u-zinteg-usage-o-${randomUUID()}`;
const memberId = `u-zinteg-usage-m-${randomUUID()}`;
const orgIds: string[] = [];
const owner: AuthUser = { id: ownerId, role: Role.owner, isActive: true };
const member: AuthUser = { id: memberId, role: Role.member, isActive: true };

const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: "ZIntegTest Usage A" } })).id;
  B = (await createTestOrganization({ data: { name: "ZIntegTest Usage B" } })).id;
  orgIds.push(A, B);
  await platformDb.user.createMany({
    data: [
      { id: ownerId, name: "Owner", email: `${ownerId}@test.local` },
      { id: memberId, name: "Member", email: `${memberId}@test.local` },
    ],
  });
  await platformDb.membership.createMany({
    data: [
      { organizationId: A, userId: ownerId, role: Role.owner },
      { organizationId: B, userId: ownerId, role: Role.owner },
      { organizationId: A, userId: memberId, role: Role.member },
    ],
  });
  await platformDb.subscription.update({
    where: { organizationId: A },
    data: { storageLimitBytesOverride: BigInt(1000), userLimitOverride: 5 },
  });
  await platformDb.subscription.update({
    where: { organizationId: B },
    data: { storageLimitBytesOverride: BigInt(5000), userLimitOverride: 9 },
  });
  for (const id of orgIds) invalidateEntitlements(id);
  await withOrganization(A, () =>
    prisma.attachment.create({
      data: {
        fileName: "a.bin",
        storageBackend: "local",
        storageKey: `org/${A}/usage-${randomUUID()}`,
        fileSize: 400,
        mimeType: "application/octet-stream",
      },
    }),
  );
  invalidateStorageUsed(A);
  invalidateStorageUsed(B);
}, 60_000);

afterAll(async () => {
  for (const id of orgIds) {
    await platformDb.attachment.deleteMany({ where: { organizationId: id } });
    await platformDb.auditLog.deleteMany({ where: { organizationId: id } });
  }
  await platformDb.membership.deleteMany({ where: { userId: { in: [ownerId, memberId] } } });
  await platformDb.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

describe("getPlanUsage", () => {
  it("per due aziende non mescola limiti ne' consumi", async () => {
    const a = await inA(() => getPlanUsage(owner));
    const b = await inB(() => getPlanUsage(owner));
    expect(a.storage).toEqual({ usedBytes: 400, limitBytes: 1000 });
    expect(b.storage).toEqual({ usedBytes: 0, limitBytes: 5000 });
    expect(a.users.limit).toBe(5);
    expect(b.users.limit).toBe(9);
    expect(a.users.used).toBe(2);
    expect(b.users.used).toBe(1);
    expect(a.state).toBe("active");
  });

  it("un member non la vede", async () => {
    await expect(inA(() => getPlanUsage(member))).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
