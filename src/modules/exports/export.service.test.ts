import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/lib/organization-context", () => ({
  currentOrganizationId: vi.fn().mockResolvedValue("org-b"),
  withWriteExemption: (_module: string, fn: () => Promise<unknown>) => fn(),
}));
const storage = vi.hoisted(() => ({ provider: { backend: "local", getStream: vi.fn() } }));
vi.mock("@/lib/storage", () => ({ createStorageProvider: () => storage.provider }));
vi.mock("./export.repository", () => ({
  findActive: vi.fn(),
  findById: vi.fn(),
  findLatest: vi.fn(),
  createQueued: vi.fn(),
  update: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./export.gate", () => ({
  assertDeletionNotStarted: vi.fn().mockResolvedValue(undefined),
  DELETION_STARTED_MESSAGE: "partita",
}));
vi.mock("./export.job", () => ({
  cleanupExports: vi.fn().mockResolvedValue({ droppedDatabases: 0, expiredJobs: 0, failedJobs: 0 }),
  runExportJob: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/modules/audit/audit.service", () => ({
  auditActor: (actor: AuthUser) => ({ userId: actor.id, channel: actor.via ?? null }),
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { Readable } from "node:stream";
import { writeAuditLog } from "@/modules/audit/audit.service";
import * as repo from "./export.repository";
import { assertDeletionNotStarted } from "./export.gate";
import { cleanupExports, runExportJob } from "./export.job";
import { getExportDownload, getLatestExport, requestOrganizationExport } from "./export.service";

const owner = { id: "u-owner", role: "owner", isActive: true, via: "ui" } as AuthUser;
const member = { id: "u-member", role: "member", isActive: true, via: "ui" } as AuthUser;

function row(over: Record<string, unknown> = {}) {
  return {
    id: "job1",
    organizationId: "org-b",
    requestedById: "u-owner",
    status: "queued",
    phase: null,
    archiveKey: null,
    archiveSize: null,
    tableCounts: null,
    fileCount: null,
    warnings: [],
    exclusions: {},
    error: null,
    expiresAt: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date(),
    ...over,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DATABASE_URL_EXPORT", "postgresql://hub_export:x@localhost:5432/hub");
  vi.mocked(repo.findActive).mockResolvedValue(null);
  vi.mocked(repo.findLatest).mockResolvedValue(null);
  vi.mocked(repo.createQueued).mockResolvedValue(row());
});

describe("solo la sessione", () => {
  it.each(["mcp", "api"] as const)("un owner con via %s e' rifiutato dal service, senza toccare niente", async (via) => {
    const token = { ...owner, via } as AuthUser;
    await expect(requestOrganizationExport(token)).rejects.toThrow(PermissionDeniedError);
    await expect(getLatestExport(token)).rejects.toThrow(PermissionDeniedError);
    await expect(getExportDownload(token, "job1")).rejects.toThrow(PermissionDeniedError);
    expect(repo.createQueued).not.toHaveBeenCalled();
    expect(repo.findLatest).not.toHaveBeenCalled();
    expect(runExportJob).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("senza via (script, test) e' rifiutato", async () => {
    await expect(requestOrganizationExport({ ...owner, via: undefined } as AuthUser)).rejects.toThrow(PermissionDeniedError);
  });

  it("la vista non porta la chiave intera dei file esclusi (id di un'altra azienda)", async () => {
    vi.mocked(repo.findLatest).mockResolvedValue(
      row({
        status: "ready",
        warnings: [
          { kind: "excluded_file", key: "org/altra-azienda/users/u1/firma.png", message: "File escluso dall'archivio: firma.png" },
          { kind: "missing_file", key: "org/org-b/a.png", message: "File non trovato" },
        ],
      }),
    );
    const view = await getLatestExport(owner);
    expect(view?.warnings[0]).toMatchObject({ kind: "excluded_file", key: "firma.png" });
    expect(JSON.stringify(view)).not.toContain("org/altra-azienda");
  });

  it("la vista porta solo i conteggi delle esclusioni per classe", async () => {
    vi.mocked(repo.findLatest).mockResolvedValue(
      row({ status: "ready", exclusions: { total: 7, byClass: { A: 4, B: 3 }, byTable: { Note: 7 } } }),
    );
    const view = await getLatestExport(owner);
    expect(view?.exclusions).toEqual({ total: 7, byClass: { A: 4, B: 3 } });
    expect(JSON.stringify(view)).not.toContain("Note");
  });
});

describe("requestOrganizationExport", () => {
  it("un member non puo' avviare", async () => {
    await expect(requestOrganizationExport(member)).rejects.toThrow(PermissionDeniedError);
    await expect(requestOrganizationExport(member)).rejects.toThrow("Solo l'owner può esportare l'azienda");
    expect(repo.createQueued).not.toHaveBeenCalled();
    expect(runExportJob).not.toHaveBeenCalled();
  });

  it("un owner crea la riga, scrive l'audit senza contenuto e avvia il job senza attenderlo", async () => {
    let release: () => void = () => undefined;
    vi.mocked(runExportJob).mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    const view = await requestOrganizationExport(owner); // torna anche se il job non e' finito
    expect(view).toMatchObject({ id: "job1", status: "queued", archiveSize: null, warnings: [] });
    expect(cleanupExports).toHaveBeenCalledWith({ organizationId: "org-b" });
    expect(runExportJob).toHaveBeenCalledWith("job1", { organizationId: "org-b" });
    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit).toMatchObject({ userId: "u-owner", action: "organization.export.requested", entityType: "ExportJob", entityId: "job1" });
    expect(audit).not.toHaveProperty("before");
    expect(audit).not.toHaveProperty("after");
    release();
  });

  it("con una attiva ritorna quella: nessuna riga, nessun audit, nessun job nuovo", async () => {
    vi.mocked(repo.findActive).mockResolvedValue(row({ id: "attivo", status: "running", phase: "dump" }));
    const view = await requestOrganizationExport(owner);
    expect(view).toMatchObject({ id: "attivo", status: "running", phase: "dump" });
    expect(repo.createQueued).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(runExportJob).not.toHaveBeenCalled();
  });

  it("se l'indice unico respinge la riga ritorna quella attiva", async () => {
    vi.mocked(repo.createQueued).mockResolvedValue(null);
    vi.mocked(repo.findActive).mockResolvedValueOnce(null).mockResolvedValueOnce(row({ id: "altro", status: "running" }));
    expect((await requestOrganizationExport(owner)).id).toBe("altro");
    expect(runExportJob).not.toHaveBeenCalled();
  });

  it("se la Partenza e' passata dopo la creazione, il job si segna failed e non parte", async () => {
    vi.mocked(assertDeletionNotStarted).mockRejectedValueOnce(new Error("deleting"));
    await expect(requestOrganizationExport(owner)).rejects.toThrow("deleting");
    expect(assertDeletionNotStarted).toHaveBeenCalledWith("org-b");
    expect(repo.update).toHaveBeenCalledWith("job1", expect.objectContaining({ status: "failed" }));
    expect(runExportJob).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("senza DATABASE_URL_EXPORT fallisce con un messaggio chiaro e non crea nulla", async () => {
    vi.stubEnv("DATABASE_URL_EXPORT", "");
    await expect(requestOrganizationExport(owner)).rejects.toThrow(ValidationError);
    await expect(requestOrganizationExport(owner)).rejects.toThrow(/Esportazione non configurata/);
    expect(repo.createQueued).not.toHaveBeenCalled();
  });

  it("una pulizia che fallisce non impedisce la richiesta", async () => {
    vi.mocked(cleanupExports).mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await requestOrganizationExport(owner)).id).toBe("job1");
  });
});

describe("getLatestExport", () => {
  it("solo l'owner; senza job ritorna null; BigInt e avvertenze nella vista", async () => {
    await expect(getLatestExport(member)).rejects.toThrow(PermissionDeniedError);
    expect(await getLatestExport(owner)).toBeNull();
    vi.mocked(repo.findLatest).mockResolvedValue(
      row({ status: "ready", archiveSize: BigInt(1234), fileCount: 3, warnings: [{ kind: "missing_file", message: "m", key: "k" }] }),
    );
    expect(await getLatestExport(owner)).toMatchObject({
      status: "ready",
      archiveSize: 1234,
      fileCount: 3,
      warnings: [{ kind: "missing_file", key: "k" }],
    });
  });
});

describe("getExportDownload", () => {
  it("se l'audit fallisce il flusso locale gia' aperto viene chiuso prima di rilanciare", async () => {
    vi.mocked(repo.findById).mockResolvedValue(row({ status: "ready", archiveKey: "k.zip", finishedAt: new Date() }));
    const source = Readable.from([Buffer.from("zip")]);
    storage.provider.getStream.mockResolvedValue(source);
    vi.mocked(writeAuditLog).mockRejectedValueOnce(new Error("audit giu'"));
    await expect(getExportDownload(owner, "job1")).rejects.toThrow("audit giu'");
    expect(source.destroyed).toBe(true);
  });
});
