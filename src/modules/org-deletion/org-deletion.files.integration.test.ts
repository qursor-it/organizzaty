import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { platformDb } from "@/lib/db";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { collectUnprefixedKeys, deleteOrganizationFiles, FILE_SOURCES, listRemainingFiles } from "./org-deletion.files";

/** Tre aziende create dal test, uno storage locale su cartella temporanea. Mai `default-organization`. */
const tag = `zfiles${Date.now().toString(36)}`;
const ids = { A: `${tag}-a`, B: `${tag}-b`, C: `${tag}-c` };
const userIds: string[] = [];
let root = "";
let storage: LocalFileStorageProvider;

async function seedOrganization(id: string, name: string) {
  await createTestOrganization({ data: { id, name } });
  const user = await platformDb.user.create({ data: { name: `U ${name}`, email: `${id}@test.local` } });
  userIds.push(user.id);
  await platformDb.membership.create({ data: { organizationId: id, userId: user.id } });
  await platformDb.userProfile.create({ data: { userId: user.id, signatureStorageKey: `legacy/${name}/firma.png` } });
  await platformDb.attachment.create({
    data: { organizationId: id, fileName: "a.txt", storageBackend: "local", storageKey: `legacy/${name}/allegato.txt`, fileSize: 1, mimeType: "text/plain" },
  });
  await platformDb.organizationSettings.create({ data: { organizationId: id, brandLogoStorageKey: `legacy/${name}/logo.png` } });
  const client = await platformDb.client.create({ data: { organizationId: id, name: `Cliente ${name}` } });
  const quote = await platformDb.quote.create({
    data: { organizationId: id, clientId: client.id, issuedByUserId: user.id, number: "1", issuerTaxRegime: "ordinario" },
  });
  await platformDb.quoteVersion.create({
    data: {
      organizationId: id,
      quoteId: quote.id,
      versionNumber: 1,
      templateId: "t",
      snapshot: { assets: { clientLogoKey: `legacy/${name}/cl.png`, brandLogoKey: null, issuerSignatureKey: `legacy/${name}/is.png` } },
      assetManifest: { brandLogo: { key: `legacy/${name}/manifest.png`, size: 1 } },
    },
  });
  await platformDb.quotePdf.create({
    data: { organizationId: id, quoteId: quote.id, version: 1, fileName: "q.pdf", storageBackend: "local", storageKey: `legacy/${name}/q.pdf`, fileSize: 1 },
  });
  await platformDb.exportJob.create({ data: { organizationId: id, requestedById: user.id, status: "ready", archiveKey: `legacy/${name}/archivio.zip` } });
}

const legacyOf = (name: string) =>
  ["firma.png", "allegato.txt", "logo.png", "cl.png", "is.png", "manifest.png", "q.pdf", "archivio.zip"].map((f) => `legacy/${name}/${f}`);

async function putAll(keys: string[]) {
  for (const key of keys) await storage.put(key, Buffer.from("x"));
}
async function present(id: string): Promise<string[]> {
  const out: string[] = [];
  for await (const k of storage.listKeys(`org/${id}/`)) out.push(k);
  return out;
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "org-files-"));
  storage = new LocalFileStorageProvider(root);
  for (const [k, id] of Object.entries(ids)) await seedOrganization(id, k);
  for (const [k, id] of Object.entries(ids)) {
    await putAll([...legacyOf(k), `org/${id}/attachments/1.bin`, `org/${id}/settings/logo.png`]);
  }
});

afterAll(async () => {
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await platformDb.$transaction([
    platformDb.exportJob.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.quotePdf.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.quoteVersion.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.quote.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.client.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.attachment.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
    platformDb.membership.deleteMany({ where: { organizationId: { in: Object.values(ids) } } }),
  ]);
  await deleteTestOrganizations({ where: { id: { in: Object.values(ids) } } });
  await rm(root, { recursive: true, force: true });
});

const exists = (key: string) => storage.get(key).then(() => true, () => false);

describe("file dell'azienda", () => {
  it("raccoglie solo le chiavi senza prefisso delle righe di questa azienda", async () => {
    const keys = await collectUnprefixedKeys(platformDb, ids.A);
    expect(keys.sort()).toEqual(legacyOf("A").sort());
  });

  it("rifiuta le chiavi con segmenti non validi anche sotto il proprio prefisso e i prefissi scritti in maiuscolo", async () => {
    await expect(deleteOrganizationFiles(storage, ids.A, [`org/${ids.A}/../${ids.B}/x`])).rejects.toThrow(/non valida/);
    await expect(deleteOrganizationFiles(storage, ids.A, [`ORG/${ids.B}/attachments/1.bin`])).rejects.toThrow(/non dell'azienda/);
    await expect(deleteOrganizationFiles(storage, ids.A, ["Platform/erasures/x.json"])).rejects.toThrow(/non dell'azienda/);
    expect(await exists(`org/${ids.B}/attachments/1.bin`)).toBe(true);
  });

  it("le sorgenti della raccolta coincidono con quelle dell'esportazione", async () => {
    const exportSource = await readFile(path.join(process.cwd(), "src/modules/exports/export.files.ts"), "utf8");
    const exported = new Set([...exportSource.matchAll(/table: "(\w+)"/g)].map((m) => m[1]));
    const ours = new Set(FILE_SOURCES.map((s) => s.table));
    // ExportJob.archiveKey esiste solo qui: l'archivio non contiene se stesso.
    expect([...ours].filter((t) => t !== "ExportJob").sort()).toEqual([...exported].sort());
    for (const { column } of FILE_SOURCES.filter((x) => x.table !== "ExportJob")) expect(exportSource, column).toContain(column.split(".")[0]);
  });

  it("rifiuta una chiave di un'altra azienda o di platform/ senza cancellare niente", async () => {
    await expect(deleteOrganizationFiles(storage, ids.A, [...legacyOf("A"), `org/${ids.B}/attachments/1.bin`])).rejects.toThrow(/non dell'azienda/);
    await expect(deleteOrganizationFiles(storage, ids.A, ["platform/erasures/x.json"])).rejects.toThrow(/non dell'azienda/);
    await expect(deleteOrganizationFiles(storage, ids.A, ["legacy/../org/x/y"])).rejects.toThrow(/non valida/);
    expect(await exists(`org/${ids.B}/attachments/1.bin`)).toBe(true);
    expect(await exists(`org/${ids.A}/attachments/1.bin`)).toBe(true);
    expect(await exists("legacy/A/firma.png")).toBe(true);
  });

  it("cancella i file di A (con e senza prefisso), lascia B e C e un secondo giro non fallisce", async () => {
    const keys = await collectUnprefixedKeys(platformDb, ids.A);
    const first = await deleteOrganizationFiles(storage, ids.A, keys);
    expect(first.deleted).toBe(legacyOf("A").length + 2);
    expect(await listRemainingFiles(storage, ids.A)).toBe(0);
    for (const key of legacyOf("A")) expect(await exists(key), key).toBe(false);
    for (const k of ["B", "C"] as const) {
      for (const key of legacyOf(k)) expect(await exists(key), key).toBe(true);
      expect(await listRemainingFiles(storage, ids[k])).toBe(2);
    }
    await expect(deleteOrganizationFiles(storage, ids.A, keys)).resolves.toBeDefined();
    expect(await listRemainingFiles(storage, ids.A)).toBe(0);
    expect(await present(ids.B)).toHaveLength(2);
  });

  it("una chiave nominata da una riga di B non entra mai nella raccolta di A", async () => {
    const keys = await collectUnprefixedKeys(platformDb, ids.A);
    expect(keys.some((k) => k.startsWith("legacy/B/") || k.startsWith("legacy/C/"))).toBe(false);
    expect((await collectUnprefixedKeys(platformDb, ids.B)).every((k) => k.startsWith("legacy/B/"))).toBe(true);
  });

  it("non raccoglie ne' cancella la firma di chi ha un'altra membership o e' amministratore di piattaforma", async () => {
    const shared = await platformDb.user.create({ data: { name: "Socio", email: `${tag}-socio@test.local` } });
    const admin = await platformDb.user.create({ data: { name: "Admin", email: `${tag}-admin@test.local` } });
    userIds.push(shared.id, admin.id);
    await platformDb.membership.createMany({
      data: [
        { organizationId: ids.A, userId: shared.id },
        { organizationId: ids.B, userId: shared.id },
        { organizationId: ids.A, userId: admin.id },
      ],
    });
    await platformDb.platformAdmin.create({ data: { userId: admin.id, grantedBy: "test" } });
    await platformDb.userProfile.createMany({
      data: [
        { userId: shared.id, signatureStorageKey: "legacy/shared/firma.png" },
        { userId: admin.id, signatureStorageKey: "legacy/admin/firma.png" },
      ],
    });
    await putAll(["legacy/shared/firma.png", "legacy/admin/firma.png"]);
    try {
      const keys = await collectUnprefixedKeys(platformDb, ids.A);
      expect(keys).not.toContain("legacy/shared/firma.png");
      expect(keys).not.toContain("legacy/admin/firma.png");
      await deleteOrganizationFiles(storage, ids.A, keys);
      expect(await exists("legacy/shared/firma.png")).toBe(true);
      expect(await exists("legacy/admin/firma.png")).toBe(true);
    } finally {
      await platformDb.platformAdmin.delete({ where: { userId: admin.id } });
    }
  });
});
