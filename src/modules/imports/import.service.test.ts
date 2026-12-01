import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

const storage = {
  createMultipart: vi.fn().mockResolvedValue({ uploadId: "up1" }),
  presignPart: vi.fn().mockResolvedValue({ url: "https://x" }),
  completeMultipart: vi.fn(),
  abortMultipart: vi.fn().mockResolvedValue(undefined),
  delete: vi.fn().mockResolvedValue(undefined),
};
const uploadPart = vi.fn().mockResolvedValue({ etag: "abc" });
let current: unknown = storage;
vi.mock("@/lib/storage", () => ({
  createStorageProvider: () => current,
  organizationKeyPrefix: (id: string) => `org/${id}/`,
}));
vi.mock("./import.job", () => ({ runImportJob: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/organization-context", () => ({ currentOrganizationId: vi.fn().mockResolvedValue("org-a") }));
vi.mock("@/modules/audit/audit.service", () => ({
  auditActor: (a: AuthUser) => ({ userId: a.id, channel: a.via ?? null }),
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/modules/subscriptions/subscription.repository", () => ({ findPlatformSettings: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.storage", () => ({ getStorageUsedBytes: vi.fn() }));
vi.mock("./import.empty", () => ({ assertOrganizationEmpty: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./import.repository", () => ({
  createUploading: vi.fn(),
  findById: vi.fn(),
  findLatest: vi.fn(),
  update: vi.fn(),
  transition: vi.fn(),
  hasCleanupPending: vi.fn().mockResolvedValue(false),
  invalidateRunningImport: vi.fn(),
}));

import { writeAuditLog } from "@/modules/audit/audit.service";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { findPlatformSettings } from "@/modules/subscriptions/subscription.repository";
import { getStorageUsedBytes } from "@/modules/subscriptions/subscription.storage";
import { assertOrganizationEmpty } from "./import.empty";
import * as repo from "./import.repository";
import { Readable } from "node:stream";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { abortImport, completeImportUpload, presignImportPart, startImportUpload, uploadImportPart } from "./import.service";
import { ImportError } from "./import.types";

const MB = 1024 * 1024;
const owner = { id: "u1", role: "owner", isActive: true, via: "ui" } as AuthUser;
const member = { id: "u2", role: "member", isActive: true, via: "ui" } as AuthUser;

function job(over: Record<string, unknown> = {}) {
  return {
    id: "j1", status: "uploading", phase: null, error: null, archiveKey: "org/org-a/imports/j1.zip",
    uploadId: "up1", partSize: 16 * MB, archiveSize: BigInt(40 * MB), ...over,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  current = storage;
  vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: true } as never);
  vi.mocked(getEntitlements).mockResolvedValue({ writable: true, limits: { storageBytes: null } } as never);
  vi.mocked(getStorageUsedBytes).mockResolvedValue(0);
  vi.mocked(repo.createUploading).mockResolvedValue(job());
  vi.mocked(repo.update).mockImplementation(async (_id, data) => job(data as never));
  vi.mocked(repo.transition).mockResolvedValue(true);
  delete process.env.HUB_IMPORT_MAX_BYTES;
});

describe("startImportUpload", () => {
  it("rifiuta chi non e' owner", async () => {
    await expect(startImportUpload(member, { size: 10, fileName: "a.zip" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });
  it("interruttore spento: 404", async () => {
    vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: false } as never);
    await expect(startImportUpload(owner, { size: 10, fileName: "a.zip" })).rejects.toBeInstanceOf(NotFoundError);
  });
  it("azienda non vuota: nessun job creato", async () => {
    vi.mocked(assertOrganizationEmpty).mockRejectedValueOnce(new ImportError("organization-not-empty", "x"));
    await expect(startImportUpload(owner, { size: 10, fileName: "a.zip" })).rejects.toMatchObject({ importCode: "organization-not-empty" });
    expect(repo.createUploading).not.toHaveBeenCalled();
  });
  it("oltre HUB_IMPORT_MAX_BYTES: archive-too-large", async () => {
    process.env.HUB_IMPORT_MAX_BYTES = "1000";
    await expect(startImportUpload(owner, { size: 1001, fileName: "a.zip" })).rejects.toMatchObject({ importCode: "archive-too-large" });
  });
  it("oltre il doppio dello spazio libero della fascia: archive-too-large", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: true, limits: { storageBytes: 100 * MB } } as never);
    vi.mocked(getStorageUsedBytes).mockResolvedValue(50 * MB);
    await expect(startImportUpload(owner, { size: 101 * MB, fileName: "a.zip" })).rejects.toMatchObject({ importCode: "archive-too-large" });
    await expect(startImportUpload(owner, { size: 100 * MB, fileName: "a.zip" })).resolves.toMatchObject({ jobId: "j1" });
  });
  it("azienda non scrivibile: organization-locked", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: false, limits: { storageBytes: null } } as never);
    await expect(startImportUpload(owner, { size: 10, fileName: "a.zip" })).rejects.toMatchObject({ importCode: "organization-locked" });
  });
  it("secondo upload: import-active", async () => {
    vi.mocked(repo.createUploading).mockResolvedValue(null);
    await expect(startImportUpload(owner, { size: 10, fileName: "a.zip" })).rejects.toMatchObject({ importCode: "import-active" });
  });
  it("crea il multiparte e scrive l'audit senza il nome del file", async () => {
    const res = await startImportUpload(owner, { size: 40 * MB, fileName: "segreto.zip" });
    expect(res).toEqual({ jobId: "j1", partSize: 16 * MB, parts: 3 });
    expect(storage.createMultipart).toHaveBeenCalledWith("org/org-a/imports/j1.zip", "application/zip");
    expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain("segreto");
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "organization.import.started" }));
  });
});

describe("presignImportPart", () => {
  it("parte fuori da 1..N: ValidationError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    await expect(presignImportPart(owner, "j1", 0)).rejects.toBeInstanceOf(ValidationError);
    await expect(presignImportPart(owner, "j1", 4)).rejects.toBeInstanceOf(ValidationError);
    await presignImportPart(owner, "j1", 3);
    expect(storage.presignPart).toHaveBeenCalledWith("org/org-a/imports/j1.zip", "up1", 3, 900, 8 * MB);
  });
  it("firma la dimensione esatta di ogni parte: partSize, tranne l'ultima", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    await presignImportPart(owner, "j1", 1);
    await presignImportPart(owner, "j1", 2);
    expect(storage.presignPart).toHaveBeenNthCalledWith(1, expect.anything(), "up1", 1, 900, 16 * MB);
    expect(storage.presignPart).toHaveBeenNthCalledWith(2, expect.anything(), "up1", 2, 900, 16 * MB);
  });
  it("job di un'altra azienda: 404", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(presignImportPart(owner, "zz", 1)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("completeImportUpload", () => {
  const parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `e${n}` }));
  it("dimensione diversa dalla dichiarata: oggetto cancellato, job failed", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    storage.completeMultipart.mockResolvedValue({ size: 41 * MB });
    await expect(completeImportUpload(owner, "j1", parts)).rejects.toMatchObject({ importCode: "size-mismatch" });
    expect(storage.delete).toHaveBeenCalledWith("org/org-a/imports/j1.zip");
    expect(repo.transition).toHaveBeenCalledWith("j1", ["uploading"], expect.objectContaining({ status: "failed", error: "size-mismatch" }));
  });
  it("dimensione giusta: queued e audit", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    storage.completeMultipart.mockResolvedValue({ size: 40 * MB });
    await completeImportUpload(owner, "j1", parts);
    expect(repo.transition).toHaveBeenCalledWith("j1", ["uploading"], expect.objectContaining({ status: "queued" }));
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "organization.import.uploaded" }));
  });
  it("numero di parti sbagliato: ValidationError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    await expect(completeImportUpload(owner, "j1", parts.slice(0, 2))).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("abortImport", () => {
  it("abortisce il multiparte e lascia il job aborted", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    await abortImport(owner, "j1");
    expect(storage.abortMultipart).toHaveBeenCalledWith("org/org-a/imports/j1.zip", "up1");
    expect(repo.transition).toHaveBeenCalledWith("j1", ["uploading"], expect.objectContaining({ status: "aborted" }));
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "organization.import.aborted" }));
  });
});

describe("abortImport con l'interruttore spento", () => {
  it("annulla comunque (ripulire non deve dipendere dall'interruttore)", async () => {
    vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: false } as never);
    vi.mocked(repo.findById).mockResolvedValue(job());
    await abortImport(owner, "j1");
    expect(storage.abortMultipart).toHaveBeenCalled();
  });
});

describe("uploadImportPart", () => {
  const body = () => Readable.from([Buffer.from("x")]);
  const local = () => Object.assign(Object.create(LocalFileStorageProvider.prototype), { uploadPart });
  it("sul disco scrive la parte e ritorna l'etag", async () => {
    current = local();
    vi.mocked(repo.findById).mockResolvedValue(job());
    await expect(uploadImportPart(owner, "j1", 2, body())).resolves.toEqual({ etag: "abc" });
    expect(uploadPart).toHaveBeenCalledWith("org/org-a/imports/j1.zip", "up1", 2, expect.anything());
  });
  it("con S3: 404", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    await expect(uploadImportPart(owner, "j1", 1, body())).rejects.toBeInstanceOf(NotFoundError);
  });
  it("parte fuori da 1..N: ValidationError; non owner: 403; interruttore spento: 404", async () => {
    current = local();
    vi.mocked(repo.findById).mockResolvedValue(job());
    await expect(uploadImportPart(owner, "j1", 4, body())).rejects.toBeInstanceOf(ValidationError);
    await expect(uploadImportPart(member, "j1", 1, body())).rejects.toBeInstanceOf(PermissionDeniedError);
    vi.mocked(findPlatformSettings).mockResolvedValue({ importEnabled: false } as never);
    await expect(uploadImportPart(owner, "j1", 1, body())).rejects.toBeInstanceOf(NotFoundError);
    expect(uploadPart).not.toHaveBeenCalled();
  });
  it("job non in upload: import-active", async () => {
    current = local();
    vi.mocked(repo.findById).mockResolvedValue(job({ status: "queued" }));
    await expect(uploadImportPart(owner, "j1", 1, body())).rejects.toMatchObject({ importCode: "import-active" });
  });
});

describe("passaggi di stato atomici", () => {
  const parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `e${n}` }));
  it("complete dopo un abort concorrente: 409, archivio cancellato, nessun lancio", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    storage.completeMultipart.mockResolvedValue({ size: 40 * MB });
    vi.mocked(repo.transition).mockResolvedValue(false);
    await expect(completeImportUpload(owner, "j1", parts)).rejects.toMatchObject({ importCode: "import-active" });
    expect(storage.delete).toHaveBeenCalledWith("org/org-a/imports/j1.zip");
  });
  it("abort dopo il complete: 409 e il multiparte non viene toccato", async () => {
    vi.mocked(repo.findById).mockResolvedValue(job());
    vi.mocked(repo.transition).mockResolvedValue(false);
    await expect(abortImport(owner, "j1")).rejects.toMatchObject({ importCode: "import-active" });
    expect(storage.abortMultipart).not.toHaveBeenCalled();
  });
});
