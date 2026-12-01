import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { withOrganization, withWriteExemption } from "@/lib/organization-context";
import { invalidateRunningImport } from "@/modules/imports/import.repository";
import { createSelfRegisteredAccount } from "@/modules/registration/registration.create";
import { deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Blocco delle scritture durante l'importazione (C3, task 4): con un ImportJob `running` l'azienda
 * e' in sola lettura, salvo dentro `withWriteExemption("import", ...)`. Due aziende: l'altra non ne risente.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const tag = `zimpw${Date.now().toString(36)}`;
let orgA = "";
let orgB = "";
let userA = "";
const userIds: string[] = [];

async function register(label: string) {
  const result = await platformDb.$transaction((tx) =>
    createSelfRegisteredAccount(tx, {
      name: `Test ${label}`,
      email: `${tag}-${label}@test.local`,
      passwordHash: null,
      organizationName: `ZIntegTest Blocco ${tag} ${label}`,
      invoicingMode: "azienda",
      legal: { terms: "2026-10", privacy: "2026-11", acceptedAt: new Date(), source: "test" },
      now: new Date(),
    }),
  );
  userIds.push(result.userId);
  return result;
}

const setJob = async (id: string, status: "uploading" | "queued" | "running" | "done") => {
  await platformDb.importJob.update({ where: { id }, data: { status } });
  invalidateRunningImport(orgA);
};
const createClient = (organizationId: string, name: string) =>
  withOrganization(organizationId, () => prisma.client.create({ data: { name } as never }));

let jobId = "";

beforeAll(async () => {
  const a = await register("a");
  orgA = a.organizationId;
  userA = a.userId;
  orgB = (await register("b")).organizationId;
  jobId = (await platformDb.importJob.create({ data: { organizationId: orgA, requestedById: userA, status: "uploading" } })).id;
});

afterAll(async () => {
  const ids = [orgA, orgB].filter(Boolean);
  if (ids.length) {
    await platformDb.$transaction(async (tx) => {
      for (const model of ["client", "importJob", "invitation", "membership", "organizationSettings", "auditLog", "userModuleAccess"] as const) {
        await (tx[model] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { organizationId: { in: ids } } });
      }
    });
    await deleteTestOrganizations({ where: { id: { in: ids } } }).catch(() => undefined);
  }
  if (userIds.length) {
    await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    await platformDb.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
  }
  await disconnectDb();
});

describe("blocco delle scritture durante l'importazione", () => {
  it("un job uploading non blocca", async () => {
    await expect(createClient(orgA, "prima")).resolves.toBeTruthy();
  });

  it("con un job queued la scrittura in A e' rifiutata (blocco gia' in coda)", async () => {
    await setJob(jobId, "queued");
    await expect(createClient(orgA, "in coda")).rejects.toMatchObject({ code: "ORGANIZATION_IMPORTING", httpStatus: 409 });
    await expect(createClient(orgB, "libero")).resolves.toBeTruthy();
  });

  it("con un job running: scrittura rifiutata in A, lettura e scrittura di B ok, scrittura import ok", async () => {
    await setJob(jobId, "running");
    await expect(createClient(orgA, "bloccato")).rejects.toMatchObject({ code: "ORGANIZATION_IMPORTING", httpStatus: 409 });
    await expect(withOrganization(orgA, () => prisma.client.findMany())).resolves.toBeInstanceOf(Array);
    await expect(createClient(orgB, "libero")).resolves.toBeTruthy();
    await expect(withWriteExemption("import", () => createClient(orgA, "dell'import"))).resolves.toBeTruthy();
  });

  it("a job finito e cache invalidata la scrittura in A passa", async () => {
    await setJob(jobId, "done");
    await expect(createClient(orgA, "dopo")).resolves.toBeTruthy();
  });
});
