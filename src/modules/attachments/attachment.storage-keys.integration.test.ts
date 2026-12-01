import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { platformDb, prisma } from "@/lib/db";
import { NotFoundError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";

/**
 * Chiavi dei file con il prefisso dell'azienda (A4, task 1): un caricamento
 * nuovo scrive sotto `org/<azienda>/`, un file nato prima (chiave senza
 * prefisso) si legge, si scarica e si cancella come sempre, e un utente di B
 * non arriva ai file di A. Lo storage è finto in memoria: il resto è vero.
 */
const stored = new Map<string, Buffer>();
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: () => ({
    backend: "local",
    put: async (key: string, data: Buffer) => {
      stored.set(key, data);
    },
    get: async (key: string) => {
      const data = stored.get(key);
      if (!data) throw new Error(`chiave assente: ${key}`);
      return data;
    },
    delete: async (key: string) => {
      stored.delete(key);
    },
    getUrl: () => null,
  }),
}));

import { deleteAttachment, getAttachmentForDownload, uploadDirectFile } from "./attachment.service";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const orgIds: string[] = [];
const userIds: string[] = [];
const attachmentIds: string[] = [];

afterEach(async () => {
  stored.clear();
  await platformDb.attachment.deleteMany({ where: { id: { in: attachmentIds } } });
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  attachmentIds.length = 0;
  userIds.length = 0;
  orgIds.length = 0;
});

async function owner(organizationId: string, label: string): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${label}`,
      email: `zinteg.chiavi.${label.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: { organizationId, role: Role.owner } },
    },
  });
  userIds.push(user.id);
  return { id: user.id, role: Role.owner, isActive: true };
}

const png = { fileName: "pixel.png", mimeType: "image/png", size: PNG.length, data: PNG };

describe("chiavi dei file con l'azienda", () => {
  it("un caricamento nuovo scrive sotto org/<azienda>/", async () => {
    const a = await owner(TEST_ORGANIZATION_ID, "A");

    const record = await uploadDirectFile(a, {}, png);
    attachmentIds.push(record.id);

    expect(record.storageKey).toMatch(new RegExp(`^org/${TEST_ORGANIZATION_ID}/files/[0-9a-f-]+\.png$`));
    expect(stored.has(record.storageKey)).toBe(true);
  });

  it("un file con la chiave vecchia (senza prefisso) si scarica e si cancella", async () => {
    const a = await owner(TEST_ORGANIZATION_ID, "A");
    stored.set("files/zinteg-vecchio.png", PNG);
    const legacy = await prisma.attachment.create({
      data: {
        entityType: null,
        entityId: null,
        fileName: "vecchio.png",
        storageBackend: "s3",
        storageKey: "files/zinteg-vecchio.png",
        fileSize: PNG.length,
        mimeType: "image/png",
        uploadedById: a.id,
      },
    });
    attachmentIds.push(legacy.id);

    const { data } = await getAttachmentForDownload(a, legacy.id);
    expect(data).toEqual(PNG);

    await deleteAttachment(a, legacy.id);
    expect(stored.has("files/zinteg-vecchio.png")).toBe(false);
  });

  it("chiavi vecchie e nuove convivono nella stessa azienda", async () => {
    const a = await owner(TEST_ORGANIZATION_ID, "A");
    stored.set("files/zinteg-convivenza.png", PNG);
    const legacy = await prisma.attachment.create({
      data: {
        fileName: "vecchio.png",
        storageBackend: "s3",
        storageKey: "files/zinteg-convivenza.png",
        fileSize: PNG.length,
        mimeType: "image/png",
        uploadedById: a.id,
      },
    });
    attachmentIds.push(legacy.id);
    const nuovo = await uploadDirectFile(a, {}, png);
    attachmentIds.push(nuovo.id);

    expect((await getAttachmentForDownload(a, legacy.id)).data).toEqual(PNG);
    expect((await getAttachmentForDownload(a, nuovo.id)).data).toEqual(PNG);
    expect(legacy.storageKey.startsWith("org/")).toBe(false);
    expect(nuovo.storageKey.startsWith("org/")).toBe(true);
  });

  it("un utente di un'altra azienda non scarica né cancella il file di A, e il file resta", async () => {
    const a = await owner(TEST_ORGANIZATION_ID, "A");
    const record = await uploadDirectFile(a, {}, png);
    attachmentIds.push(record.id);

    const organizationB = await createTestOrganization({ data: { name: "ZIntegTest Chiavi B" } });
    orgIds.push(organizationB.id);
    const b = await owner(organizationB.id, "B");

    await withOrganization(organizationB.id, async () => {
      await expect(getAttachmentForDownload(b, record.id)).rejects.toBeInstanceOf(NotFoundError);
      await expect(deleteAttachment(b, record.id)).rejects.toBeInstanceOf(NotFoundError);
    });
    expect(stored.has(record.storageKey)).toBe(true);
  });
});
