import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { StorageLimitError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * La quota di spazio sul database vero, con i ruoli: A ha un override basso, B e' senza limiti
 * (-1, come Qursor). Lo storage e' finto e conta le chiamate: un rifiuto non deve scrivere ne'
 * sullo storage ne' nel database.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const stored = new Map<string, Buffer>();
const putCalls = { n: 0 };
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createStorageProvider: () => ({
    backend: "local",
    put: async (key: string, data: Buffer) => {
      putCalls.n += 1;
      stored.set(key, data);
    },
    get: async (key: string) => stored.get(key) ?? Buffer.alloc(0),
    delete: async (key: string) => {
      stored.delete(key);
    },
    getUrl: () => null,
  }),
}));

import { duplicateNote } from "@/modules/notes/note.service";
import { deleteAttachment, uploadDirectFile } from "@/modules/attachments/attachment.service";
import * as quoteRepo from "@/modules/quotes/quote.repository";
import { addFileToSubmissionPublic } from "@/modules/file-shares/file-share.service";
import { invalidateEntitlements } from "./subscription.entitlements";
import { getStorageUsedBytes, invalidateStorageUsed } from "./subscription.storage";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const png = { fileName: "pixel.png", mimeType: "image/png", size: PNG.length, data: PNG };

let A = "";
let B = "";
const userId = `u-zinteg-storage-${randomUUID()}`;
let actor: AuthUser;
const orgIds: string[] = [];

const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);

async function setLimitA(bytes: number | null) {
  await platformDb.subscription.update({ where: { organizationId: A }, data: { storageLimitBytesOverride: bytes } });
  invalidateEntitlements(A);
  invalidateStorageUsed(A);
}

/** Una riga allegato gia' presente, con la dimensione voluta (senza passare dall'upload). */
async function seed(organizationId: string, fileSize: number) {
  const row = await withOrganization(organizationId, () =>
    prisma.attachment.create({
      data: {
        fileName: "seed.bin",
        storageBackend: "local",
        storageKey: `org/${organizationId}/seed-${randomUUID()}`,
        fileSize,
        mimeType: "application/octet-stream",
      },
    }),
  );
  invalidateStorageUsed(organizationId);
  return row;
}
const attachmentCount = (organizationId: string) =>
  platformDb.attachment.count({ where: { organizationId, deletedAt: null } });

async function cleanOrganization(id: string) {
  await platformDb.note.deleteMany({ where: { organizationId: id } });
  await platformDb.quote.deleteMany({ where: { organizationId: id } });
  await platformDb.fileShare.deleteMany({ where: { organizationId: id } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: id } });
  await platformDb.attachment.deleteMany({ where: { organizationId: id } });
  await platformDb.client.deleteMany({ where: { organizationId: id } });
}

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: "ZIntegTest Storage A" } })).id;
  B = (await createTestOrganization({ data: { name: "ZIntegTest Storage B" } })).id;
  orgIds.push(A, B);
  await platformDb.user.create({ data: { id: userId, name: "Storage", email: `${userId}@test.local` } });
  await platformDb.membership.createMany({
    data: [
      { organizationId: A, userId, role: Role.owner },
      { organizationId: B, userId, role: Role.owner },
    ],
  });
  actor = { id: userId, role: Role.owner, isActive: true };
}, 60_000);

beforeEach(async () => {
  stored.clear();
  putCalls.n = 0;
  for (const id of orgIds) await cleanOrganization(id);
  await setLimitA(1000);
  invalidateStorageUsed(B);
});

afterAll(async () => {
  for (const id of orgIds) {
    await cleanOrganization(id);
    await platformDb.auditLog.deleteMany({ where: { organizationId: id } });
  }
  await platformDb.membership.deleteMany({ where: { userId } });
  await platformDb.user.deleteMany({ where: { id: userId } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
}, 60_000);

describe("limite di spazio per azienda", () => {
  it("sotto il limite il caricamento riesce, oltre e' rifiutato senza toccare storage e database", async () => {
    await seed(A, 800);
    const ok = await inA(() => uploadDirectFile(actor, {}, png));
    expect(ok.storageKey.startsWith(`org/${A}/`)).toBe(true);
    expect(putCalls.n).toBe(1);

    await seed(A, 100); // 800 + 70 + 100 = 970: un altro PNG da 70 byte porta a 1040
    const error = await inA(() => uploadDirectFile(actor, {}, png)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageLimitError);
    expect((error as StorageLimitError).code).toBe("STORAGE_LIMIT_EXCEEDED");
    expect((error as StorageLimitError).httpStatus).toBe(413);
    expect(putCalls.n).toBe(1);
    expect(await attachmentCount(A)).toBe(3);
  });

  it("duplicare una nota con allegati rispetta la quota: oltre il residuo si rifiuta, dentro si copia", async () => {
    const note = await inA(() =>
      prisma.note.create({ data: { title: "ZInteg storage", authorId: userId, content: "", isPublic: true } }),
    );
    await withOrganization(A, () =>
      prisma.attachment.create({
        data: {
          entityType: "note",
          entityId: note.id,
          fileName: "grande.bin",
          storageBackend: "local",
          storageKey: `org/${A}/note-src-${randomUUID()}`,
          fileSize: 600,
          mimeType: "application/octet-stream",
        },
      }),
    );
    invalidateStorageUsed(A);
    // Usati 600 su 1000: la copia da 600 porterebbe a 1200.
    const error = await inA(() => duplicateNote(actor, note.id)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageLimitError);
    expect(putCalls.n).toBe(0);
    expect(await attachmentCount(A)).toBe(1);

    await setLimitA(1300);
    await inA(() => duplicateNote(actor, note.id));
    expect(putCalls.n).toBe(1);
    expect(await attachmentCount(A)).toBe(2);
    expect(await inA(() => getStorageUsedBytes(A))).toBe(1200);
  });

  it("l'altra azienda, senza limite, carica lo stesso file", async () => {
    await seed(A, 990);
    await expect(inA(() => uploadDirectFile(actor, {}, png))).rejects.toBeInstanceOf(StorageLimitError);
    await expect(inB(() => uploadDirectFile(actor, {}, png))).resolves.toMatchObject({ fileSize: PNG.length });
  });

  it("Qursor (override -1) non ha limiti, nemmeno con molti byte gia' usati", async () => {
    await seed(B, 2_000_000_000);
    await expect(inB(() => uploadDirectFile(actor, {}, png))).resolves.toBeDefined();
  });

  it("un archivio di export, anche enorme, non conta", async () => {
    await platformDb.exportJob.create({
      data: {
        organizationId: A,
        requestedById: userId,
        status: "ready",
        archiveKey: `org/${A}/exports/x.zip`,
        archiveSize: BigInt(5) * BigInt(1024 ** 4),
      },
    });
    invalidateStorageUsed(A);
    expect(await inA(() => getStorageUsedBytes(A))).toBe(0);
    await expect(inA(() => uploadDirectFile(actor, {}, png))).resolves.toBeDefined();
  });

  it("un PDF di preventivo generato oltre il limite passa comunque, e conta nella somma", async () => {
    await seed(A, 900);
    const client = await withOrganization(A, () => prisma.client.create({ data: { name: "ZInteg storage" } }));
    const quote = await withOrganization(A, () =>
      prisma.quote.create({
        data: { clientId: client.id, issuedByUserId: userId, number: "ZS-1", issuerTaxRegime: "ordinario" },
      }),
    );
    await withOrganization(A, () =>
      quoteRepo.addPdf({
        quoteId: quote.id,
        version: 1,
        fileName: "p.pdf",
        storageBackend: "local",
        storageKey: `org/${A}/quotes/p.pdf`,
        fileSize: 5000,
        generatedById: userId,
      }),
    );
    invalidateStorageUsed(A);
    expect(await inA(() => getStorageUsedBytes(A))).toBe(5900);
    // Ora l'azienda e' oltre il limite: un caricamento scelto dall'utente e' rifiutato.
    await expect(inA(() => uploadDirectFile(actor, {}, png))).rejects.toBeInstanceOf(StorageLimitError);
  });

  it("cancellare un allegato libera spazio: il caricamento prima rifiutato ora riesce", async () => {
    const big = await seed(A, 990);
    await expect(inA(() => uploadDirectFile(actor, {}, png))).rejects.toBeInstanceOf(StorageLimitError);
    const before = await inA(() => getStorageUsedBytes(A));
    await inA(() => deleteAttachment(actor, big.id));
    const after = await inA(() => getStorageUsedBytes(A));
    expect(before - after).toBe(990);
    await expect(inA(() => uploadDirectFile(actor, {}, png))).resolves.toBeDefined();
  });

  it("scendere sotto l'uso attuale non cancella nulla: solo il nuovo caricamento e' rifiutato", async () => {
    const existing = await seed(A, 900);
    await setLimitA(500);
    await expect(inA(() => uploadDirectFile(actor, {}, png))).rejects.toBeInstanceOf(StorageLimitError);
    const row = await platformDb.attachment.findUnique({ where: { id: existing.id } });
    expect(row?.deletedAt).toBeNull();
    expect(await inA(() => getStorageUsedBytes(A))).toBe(900);
  });

  it("il link pubblico oltre il limite e' rifiutato con il messaggio per chi carica", async () => {
    await seed(A, 990);
    const share = await platformDb.fileShare.create({
      data: { organizationId: A, type: "upload", title: "ZInteg", publicToken: `zt-${randomUUID()}`, passwordHash: "x" },
    });
    const submission = await platformDb.fileShareSubmission.create({
      data: { organizationId: A, shareId: share.id, uploaderName: "Esterno" },
    });
    const error = await inA(() =>
      addFileToSubmissionPublic(
        share.publicToken,
        { shareId: share.id, pw: share.passwordUpdatedAt.getTime() },
        submission.id,
        png,
      ),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageLimitError);
    expect((error as StorageLimitError).message).toBe(
      "Lo spazio dell'azienda è esaurito, avvisa chi ti ha inviato il link.",
    );
    expect(putCalls.n).toBe(0);
  });
});
