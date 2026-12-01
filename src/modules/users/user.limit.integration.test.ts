import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { ConflictError, UserLimitError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Il limite di utenti sul database vero: A ha un override basso, B e' senza limiti (-1, come
 * Qursor). Conta gli utenti attivi dell'azienda, non gli account macchina ne' gli eliminati.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { createUserWithPassword, setActive, updateUser } from "./user.service";

let A = "";
let B = "";
let actor: AuthUser;
const orgIds: string[] = [];
const extraUserIds: string[] = [];
const tag = randomUUID().slice(0, 8);
let n = 0;

const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);

async function setLimitA(users: number | null) {
  await platformDb.subscription.update({ where: { organizationId: A }, data: { userLimitOverride: users } });
  invalidateEntitlements(A);
}

async function seedUser(
  organizationId: string,
  extra: { isActive?: boolean; isServiceAccount?: boolean; deletedAt?: Date } = {},
) {
  const id = `u-zinteg-limit-${randomUUID()}`;
  await platformDb.user.create({
    data: {
      id,
      name: "Limite",
      email: `${id}@test.local`,
      ...extra,
      memberships: { create: { organizationId, role: Role.member } },
    },
  });
  extraUserIds.push(id);
  return id;
}

const invite = (inOrg: typeof inA) =>
  inOrg(() =>
    createUserWithPassword(actor, {
      name: "Nuovo",
      email: `nuovo-${tag}-${n++}@test.local`,
      password: "Password-Lunga-123",
      role: "member",
    }),
  );
const activeCount = (organizationId: string) =>
  platformDb.user.count({
    where: { isActive: true, deletedAt: null, memberships: { some: { organizationId } } },
  });

/** Toglie gli utenti creati dai test (seed e inviti), lasciando l'owner. */
async function cleanExtraUsers() {
  const created = await platformDb.user.findMany({
    where: { email: { startsWith: `nuovo-${tag}` } },
    select: { id: true },
  });
  const ids = [...extraUserIds, ...created.map((u) => u.id)];
  await platformDb.userProfile.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.user.deleteMany({ where: { id: { in: ids } } });
  extraUserIds.length = 0;
}

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: "ZIntegTest Limite Utenti A" } })).id;
  B = (await createTestOrganization({ data: { name: "ZIntegTest Limite Utenti B" } })).id;
  orgIds.push(A, B);
  const ownerId = `u-zinteg-limit-owner-${randomUUID()}`;
  await platformDb.user.create({ data: { id: ownerId, name: "Owner", email: `${ownerId}@test.local` } });
  await platformDb.membership.createMany({
    data: [
      { organizationId: A, userId: ownerId, role: Role.owner },
      { organizationId: B, userId: ownerId, role: Role.owner },
    ],
  });
  actor = { id: ownerId, role: Role.owner, isActive: true };
}, 60_000);

beforeEach(async () => {
  await setLimitA(2);
  await platformDb.subscription.update({ where: { organizationId: B }, data: { userLimitOverride: -1 } });
  invalidateEntitlements(B);
});

afterEach(cleanExtraUsers);

afterAll(async () => {
  await cleanExtraUsers();
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: actor.id } });
  await platformDb.user.deleteMany({ where: { id: actor.id } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

describe("limite di utenti per azienda", () => {
  it("con limite 2 e due utenti attivi (l'owner e uno) il terzo e' rifiutato, con un posto in piu' riesce", async () => {
    await seedUser(A);
    const error = await invite(inA).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserLimitError);
    expect((error as UserLimitError).code).toBe("USER_LIMIT_EXCEEDED");
    expect((error as UserLimitError).httpStatus).toBe(409);
    expect(await activeCount(A)).toBe(2);

    await setLimitA(3);
    const created = await invite(inA);
    expect(created.isActive).toBe(true);
    expect(await activeCount(A)).toBe(3);
  });

  it("un account macchina non occupa un posto", async () => {
    await seedUser(A, { isServiceAccount: true });
    await seedUser(A, { isServiceAccount: true });
    await expect(invite(inA)).resolves.toMatchObject({ isActive: true }); // owner + nuovo = 2
    await expect(invite(inA)).rejects.toBeInstanceOf(UserLimitError);
  });

  it("un utente eliminato o disattivato non occupa un posto", async () => {
    await seedUser(A, { deletedAt: new Date() });
    await seedUser(A, { isActive: false });
    await expect(invite(inA)).resolves.toMatchObject({ isActive: true });
  });

  it("riattivare oltre il limite e' rifiutato (setActive e updateUser), sotto il limite riesce", async () => {
    const off = await seedUser(A, { isActive: false });
    await seedUser(A);
    const viaSetActive = await inA(() => setActive(actor, { userId: off, isActive: true })).catch((e: unknown) => e);
    expect(viaSetActive).toBeInstanceOf(UserLimitError);
    const user = await platformDb.user.findUniqueOrThrow({ where: { id: off } });
    const viaUpdate = await inA(() =>
      updateUser(actor, { userId: off, name: user.name, email: user.email, role: "member", isActive: true }),
    ).catch((e: unknown) => e);
    expect(viaUpdate).toBeInstanceOf(UserLimitError);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: off } })).isActive).toBe(false);

    await setLimitA(3);
    await expect(inA(() => setActive(actor, { userId: off, isActive: true }))).resolves.toMatchObject({ isActive: true });
  });

  it("scendere di fascia con piu' utenti del limite non toglie nessuno, ma rifiuta le aggiunte", async () => {
    await setLimitA(null);
    const ids = [await seedUser(A), await seedUser(A)]; // con l'owner: 3 attivi
    const off = await seedUser(A, { isActive: false });
    await setLimitA(1);
    expect(await activeCount(A)).toBe(3);
    for (const id of ids) {
      expect((await platformDb.user.findUniqueOrThrow({ where: { id } })).isActive).toBe(true);
    }
    await expect(invite(inA)).rejects.toBeInstanceOf(UserLimitError);
    await expect(inA(() => setActive(actor, { userId: off, isActive: true }))).rejects.toBeInstanceOf(UserLimitError);
    // Disattivare resta possibile: si rientra a poco a poco.
    await expect(inA(() => setActive(actor, { userId: ids[0], isActive: false }))).resolves.toMatchObject({
      isActive: false,
    });
  });

  it("le membership di un'altra azienda non contano, e con -1 (Qursor) non c'e' limite", async () => {
    await seedUser(B);
    await seedUser(B);
    await seedUser(B);
    await seedUser(A); // A: 2 attivi, pieno
    await expect(invite(inA)).rejects.toBeInstanceOf(UserLimitError);
    await expect(invite(inB)).resolves.toMatchObject({ isActive: true });
    await expect(invite(inB)).resolves.toMatchObject({ isActive: true });
  });
});

describe("creazione diretta: email e audit", () => {
  it("salva l'email in minuscolo e lascia l'audit user.created_direct", async () => {
    await setLimitA(null);
    const created = await inA(() =>
      createUserWithPassword(actor, {
        name: "Maiuscole",
        email: `  NUOVO-${tag}-case@Test.Local `,
        password: "Password-Lunga-123",
      }),
    );
    expect(created.email).toBe(`nuovo-${tag}-case@test.local`);
    const audit = await platformDb.auditLog.findFirst({
      where: { organizationId: A, action: "user.created_direct", entityId: created.id },
    });
    expect(audit?.userId).toBe(actor.id);
  });

  it("un'email gia' registrata con maiuscole diverse, anche in un'altra azienda, e' un conflitto", async () => {
    await setLimitA(null);
    const existing = await seedUser(B);
    const email = (await platformDb.user.findUniqueOrThrow({ where: { id: existing } })).email;
    await expect(
      inA(() => createUserWithPassword(actor, { name: "Doppio", email: email.toUpperCase(), password: "Password-Lunga-123" })),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
