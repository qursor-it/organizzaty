import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { withOrganization } from "@/lib/organization-context";
import type { StorageProvider } from "@/lib/storage";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createSelfRegisteredAccount } from "@/modules/registration/registration.create";
import { deleteTestOrganizations } from "@/tests/integration/organizations";
import { assertOrganizationEmpty, BIRTH_MODELS, CHECKED_MODELS } from "./import.empty";
import { ImportError } from "./import.types";

/**
 * Azienda vuota (C3, task 4): una appena registrata lo e', ogni riga di dominio, un secondo membro,
 * un invito o un oggetto fuori da imports/ la rendono non vuota. Due aziende: una non influisce sull'altra.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const tag = `zimpe${Date.now().toString(36)}`;
let root = "";
let storage: StorageProvider;
let orgA = "";
let orgB = "";
const userIds: string[] = [];

async function register(label: string) {
  const result = await platformDb.$transaction((tx) =>
    createSelfRegisteredAccount(tx, {
      name: `Test ${label}`,
      email: `${tag}-${label}@test.local`,
      passwordHash: null,
      organizationName: `ZIntegTest Vuota ${tag} ${label}`,
      invoicingMode: "azienda",
      legal: { terms: "2026-10", privacy: "2026-11", acceptedAt: new Date(), source: "test" },
      now: new Date(),
    }),
  );
  userIds.push(result.userId);
  return result.organizationId;
}

const check = (organizationId: string) =>
  withOrganization(organizationId, () => assertOrganizationEmpty(prisma, organizationId, storage));
const expectNotEmpty = async (organizationId: string, where: string) => {
  const error = await check(organizationId).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ImportError);
  expect((error as ImportError).importCode).toBe("organization-not-empty");
  expect((error as ImportError).message).toContain(where);
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "import-empty-"));
  storage = new LocalFileStorageProvider(root);
  orgA = await register("a");
  orgB = await register("b");
});

afterAll(async () => {
  const ids = [orgA, orgB].filter(Boolean);
  if (ids.length) {
    await platformDb.$transaction(async (tx) => {
      for (const model of ["note", "client", "invitation", "membership", "organizationSettings", "auditLog", "userModuleAccess"] as const) {
        await (tx[model] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { organizationId: { in: ids } } });
      }
    });
    await deleteTestOrganizations({ where: { id: { in: ids } } }).catch(() => undefined);
  }
  if (userIds.length) {
    await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await platformDb.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
  }
  rmSync(root, { recursive: true, force: true });
  await disconnectDb();
});

describe("catalogo", () => {
  it("ogni modello dell'azienda e' di nascita o controllato, e viceversa", () => {
    const decided = new Set([...Object.keys(BIRTH_MODELS), ...CHECKED_MODELS]);
    expect([...ORGANIZATION_MODELS].filter((m) => !decided.has(m))).toEqual([]);
    expect([...decided].filter((m) => !ORGANIZATION_MODELS.has(m))).toEqual([]);
    expect(CHECKED_MODELS.filter((m) => m in BIRTH_MODELS)).toEqual([]);
  });
});

describe("assertOrganizationEmpty", () => {
  it("fallisce chiuso senza contesto", async () => {
    await expect(assertOrganizationEmpty(prisma, orgA, storage)).rejects.toThrow();
  });

  it("un'azienda appena registrata e' vuota", async () => {
    await expect(check(orgA)).resolves.toBeUndefined();
  });

  it("un oggetto sotto imports/ non conta, uno sotto files/ si", async () => {
    await storage.put(`org/${orgB}/imports/archivio.zip`, Buffer.from("x"), "application/zip");
    await expect(check(orgB)).resolves.toBeUndefined();
    await storage.put(`org/${orgB}/files/a.txt`, Buffer.from("x"), "text/plain");
    await expectNotEmpty(orgB, "storage");
    await storage.delete(`org/${orgB}/files/a.txt`);
    await expect(check(orgB)).resolves.toBeUndefined();
  });

  it("notifiche e registro attivita' non contano", async () => {
    await withOrganization(orgB, async () => {
      await prisma.notification.create({ data: { userId: userIds[1], type: "mention", title: "t", url: "/", entityType: "X", entityId: "1" } as never });
      await prisma.auditLog.create({ data: { action: "test", entityType: "X", entityId: "1" } as never });
    });
    await expect(check(orgB)).resolves.toBeUndefined();
  });

  it("un Cliente, una Nota, un secondo membro e un invito la rendono non vuota; l'altra azienda no", async () => {
    const client = await withOrganization(orgA, () => prisma.client.create({ data: { name: "C" } as never }));
    await expectNotEmpty(orgA, "Client");
    await expect(check(orgB)).resolves.toBeUndefined();
    await withOrganization(orgA, () => prisma.client.delete({ where: { id: client.id } }));
    await expect(check(orgA)).resolves.toBeUndefined();

    await withOrganization(orgA, () => prisma.note.create({ data: { authorId: userIds[0], title: "n", content: "n" } as never }));
    await expectNotEmpty(orgA, "Note");
    await withOrganization(orgA, () => prisma.note.deleteMany({}));

    await withOrganization(orgA, () =>
      prisma.invitation.create({
        data: { email: `${tag}-inv@test.local`, name: "I", tokenHash: `${tag}-hash`, expiresAt: new Date(Date.now() + 3_600_000), invitedById: userIds[0] } as never,
      }),
    );
    await expectNotEmpty(orgA, "Invitation");
    await withOrganization(orgA, () => prisma.invitation.deleteMany({}));

    await platformDb.membership.create({ data: { organizationId: orgA, userId: userIds[1], role: "member" } as never });
    await expectNotEmpty(orgA, "Membership");
    await platformDb.membership.deleteMany({ where: { organizationId: orgA, userId: userIds[1] } });
    await expect(check(orgA)).resolves.toBeUndefined();
  });
});
