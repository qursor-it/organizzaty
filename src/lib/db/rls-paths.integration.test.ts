import { afterAll, afterEach, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { jwtCallback } from "@/lib/auth/jwt-callbacks";
import { findActiveMember, organizationOfUser } from "@/lib/auth/member";
import { appBase, disconnectDb, platformDb, prisma } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { MissingOrganizationError, withOrganization } from "@/lib/organization-context";
import { anonymousBrandOrganizationId } from "@/lib/platform/public-brand";
import { organizationOfFileShareToken } from "@/lib/platform/public-tokens";
import { getPublicBrand } from "@/modules/settings/settings.service";
import { login } from "@/modules/users/user.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Percorsi senza contesto con la RLS accesa (fase B1, task 6). Niente wrapper
 * di vitest-organization: qui nessun test gira dentro un'azienda, come il login
 * e le pagine anonime. Con `hub_app` (NOBYPASSRLS) una lettura di `User` con
 * `include` di membership torna vuota senza errore: il login smetterebbe di
 * funzionare in silenzio. Le prove sul ruolo app si saltano senza ruoli.
 */
const hasAppRole = Boolean(process.env.DATABASE_URL_APP?.trim());
const stamp = Date.now();
const userIds: string[] = [];
const orgIds: string[] = [];

async function organization(name: string) {
  const created = await createTestOrganization({ data: { name, settings: { create: {} } } });
  orgIds.push(created.id);
  return created.id;
}

async function userWithPassword(organizationId: string, password: string, tag: string) {
  const created = await platformDb.user.create({
    data: {
      name: "ZIntegTest Paths",
      email: `zinteg-paths-${stamp}-${tag}@test.local`,
      passwordHash: await hashPassword(password),
      memberships: { create: { organizationId, role: Role.admin } },
    },
  });
  userIds.push(created.id);
  return created;
}

afterEach(async () => {
  await platformDb.fileShare.deleteMany({ where: { publicToken: { startsWith: `zinteg-paths-${stamp}` } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
  const ids = orgIds.splice(0);
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: ids } } });
});

afterAll(async () => {
  await disconnectDb();
});

describe("(a) login e callback JWT su un database con due aziende", () => {
  it("login() trova l'utente e la sua azienda, senza contesto", async () => {
    const b = await organization("ZIntegTest Paths B");
    const u = await userWithPassword(b, "pw-prova-123", "login");
    await expect(login({ email: u.email, password: "pw-prova-123" })).resolves.toMatchObject({
      id: u.id,
      role: Role.admin,
      organizationId: b,
    });
    await expect(login({ email: u.email, password: "sbagliata-1" })).rejects.toThrow();
  });

  it("la callback JWT ricava l'azienda per una sessione che non l'ha", async () => {
    const b = await organization("ZIntegTest Paths B");
    const u = await userWithPassword(b, "pw-prova-123", "jwt");
    const token = await jwtCallback({ token: { id: u.id } });
    expect(token["organizationId"]).toBe(b);
  });
});

describe("(b) token pubblico: azienda dal token, poi solo quella", () => {
  it("organizationOfFileShareToken senza contesto, poi withOrganization vede solo l'azienda del token", async () => {
    const b = await organization("ZIntegTest Paths B");
    const token = `zinteg-paths-${stamp}-share`;
    await platformDb.fileShare.create({
      data: { organizationId: b, type: "download", title: "ZIntegTest B", publicToken: token, passwordHash: "x" },
    });
    await platformDb.fileShare.create({
      data: {
        organizationId: DEFAULT_ORGANIZATION_ID,
        type: "download",
        title: "ZIntegTest default",
        publicToken: `zinteg-paths-${stamp}-share-default`,
        passwordHash: "x",
      },
    });

    const organizationId = await organizationOfFileShareToken(token);
    expect(organizationId).toBe(b);
    const titles = await withOrganization(organizationId!, async () =>
      (await prisma.fileShare.findMany({ where: { title: { startsWith: "ZIntegTest" } }, select: { title: true } })).map(
        (r) => r.title,
      ),
    );
    expect(titles).toEqual(["ZIntegTest B"]);
  });
});

describe("(c) findActiveMember con platformDb", () => {
  it("trova la membership senza contesto", async () => {
    const b = await organization("ZIntegTest Paths B");
    const u = await userWithPassword(b, "pw-prova-123", "member");
    expect(await findActiveMember(platformDb, u.id)).toMatchObject({ id: u.id, organizationId: b, role: Role.admin });
    expect(await organizationOfUser(u.id)).toBe(b);
  });
});

describe("(d) brand anonimo e seed: l'azienda nota", () => {
  it("il brand dell'azienda di default si legge dentro withOrganization", async () => {
    const brand = await withOrganization(DEFAULT_ORGANIZATION_ID, getPublicBrand);
    expect(brand.name).toEqual(expect.any(String));
  });

  it("con piu' aziende il brand anonimo e' null", async () => {
    await organization("ZIntegTest Paths B");
    expect(await anonymousBrandOrganizationId()).toBeNull();
  });
});

describe("(e) senza contesto i modelli d'azienda non si leggono", () => {
  it("prisma.task.findMany() lancia MissingOrganizationError", async () => {
    await expect(prisma.task.findMany()).rejects.toBeInstanceOf(MissingOrganizationError);
  });

  it.skipIf(!hasAppRole)("una query grezza su appBase senza set_config ritorna zero righe", async () => {
    const rows = await appBase.$queryRaw<{ id: string }[]>`SELECT "organizationId" AS id FROM "OrganizationSettings"`;
    expect(rows).toEqual([]);
  });

  it.skipIf(!hasAppRole)("User col client app senza contesto: non si legge (policy per membership), senza errore", async () => {
    const b = await organization("ZIntegTest Paths B");
    const u = await userWithPassword(b, "pw-prova-123", "nested");
    const row = await prisma.user.findUnique({ where: { id: u.id }, select: { memberships: { select: { id: true } } } });
    expect(row).toBeNull();
  });
});
