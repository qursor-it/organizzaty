import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { disconnectDb, platformDb } from "@/lib/db";
import { ConflictError, UnauthorizedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * L'email canonica (minuscolo, senza spazi) sul database vero: login, modifica
 * dell'utente, invito e recupero la cercano esatta sull'input normalizzato. Niente `ILIKE`:
 * `_` e `%` non sono jolly.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { isEmailRegistered } from "@/lib/platform/email-registered";
import { findCandidateByEmail } from "@/modules/password-reset/password-reset.repository";
import { login, updateUser } from "./user.service";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "Password-Lunga-123";
let A = "";
let B = "";
let actor: AuthUser;
const orgIds: string[] = [];
const userIds: string[] = [];

async function seedUser(email: string, organizationId: string, role: Role = Role.member, passwordHash: string | null = null) {
  const id = `u-zinteg-can-${randomUUID()}`;
  await platformDb.user.create({
    data: { id, name: "Utente", email, passwordHash, memberships: { create: { organizationId, role } } },
  });
  userIds.push(id);
  return id;
}

const emailOf = (label: string) => `can-${tag}-${label}@test.local`;

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: `ZIntegTest Canonica A ${tag}` } })).id;
  B = (await createTestOrganization({ data: { name: `ZIntegTest Canonica B ${tag}` } })).id;
  orgIds.push(A, B);
  actor = { id: await seedUser(emailOf("owner"), A, Role.owner), role: Role.owner, isActive: true };
}, 60_000);

afterAll(async () => {
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  const born = await platformDb.user.findMany({ where: { email: { startsWith: `can-${tag}-` } }, select: { id: true } });
  const ids = [...userIds, ...born.map((u) => u.id)];
  await platformDb.membership.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.user.deleteMany({ where: { id: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

describe("login con l'email in forma diversa", () => {
  it("un utente salvato in minuscolo entra scrivendo le maiuscole e gli spazi", async () => {
    const email = emailOf("luisa");
    const id = await seedUser(email, A, Role.member, await hashPassword(PASSWORD));
    for (const typed of [email.toUpperCase(), `  ${email.replace("can-", "Can-")} `, email]) {
      await expect(login({ email: typed, password: PASSWORD })).resolves.toMatchObject({ id, email, organizationId: A });
    }
    await expect(login({ email: email.toUpperCase(), password: "sbagliata-123" })).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("il carattere _ non fa da jolly: mario_rossi non entra come mario.rossi", async () => {
    const real = emailOf("mario.rossi");
    await seedUser(real, A, Role.member, await hashPassword(PASSWORD));
    await expect(login({ email: emailOf("mario_rossi"), password: PASSWORD })).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("modifica dell'utente", () => {
  const edit = (userId: string, email: string) =>
    withOrganization(A, () => updateUser(actor, { userId, name: "Utente", email, role: Role.member, isActive: true }));

  it("cambiare solo le maiuscole verso l'email di un altro account (anche di un'altra azienda) e' un conflitto", async () => {
    const mine = await seedUser(emailOf("mio"), A);
    const theirs = emailOf("altro");
    await seedUser(theirs, B);
    const error = await edit(mine, theirs.toUpperCase()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: mine } })).email).toBe(emailOf("mio"));
  });

  it("un'email nuova si salva in minuscolo; cambiare le maiuscole della propria non e' un conflitto", async () => {
    const id = await seedUser(emailOf("rinomina"), A);
    await edit(id, `  ${emailOf("rinominata").toUpperCase()} `);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id } })).email).toBe(emailOf("rinominata"));
    await edit(id, emailOf("rinominata").toUpperCase());
    expect((await platformDb.user.findUniqueOrThrow({ where: { id } })).email).toBe(emailOf("rinominata"));
  });
});

describe("ricerca esatta, senza jolly", () => {
  it("isEmailRegistered e il candidato del recupero non trattano _ e % come jolly", async () => {
    const real = emailOf("anna.verdi");
    const id = await seedUser(real, A);
    expect(await isEmailRegistered(real.toUpperCase())).toBe(true);
    expect((await findCandidateByEmail(` ${real.toUpperCase()} `))?.id).toBe(id);

    for (const lookalike of [emailOf("anna_verdi"), emailOf("anna%"), emailOf("%")]) {
      expect(await isEmailRegistered(lookalike)).toBe(false);
      expect(await findCandidateByEmail(lookalike)).toBeNull();
    }
  });
});
