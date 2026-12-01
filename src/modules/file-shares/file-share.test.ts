import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { addDaysToKey, dayKeyInTz, romeHourFloat } from "@/lib/datetime";
import {
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import {
  createShareSchema,
  MAX_SUBMISSION_FILES,
  updateShareSchema,
} from "./file-share.schema";

/**
 * Unit test del modulo condivisioni file: regole di dominio degli schema,
 * service admin e service pubblico (repository e dipendenze incrociate
 * mockati, pattern call-proposal.test.ts).
 */

const fakeProvider = {
  put: vi.fn(() => Promise.resolve()),
  get: vi.fn(() => Promise.resolve(Buffer.from("x"))),
  delete: vi.fn(() => Promise.resolve()),
  getUrl: vi.fn(() => null),
};

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
// Moduli spenti dall'azienda: si decide nel test (vedi i test dei link pubblici).
const spenti = vi.hoisted(() => ({ moduli: [] as string[] }));
vi.mock("@/modules/settings/settings.service", () => ({
  isModuleDisabledForOrganization: vi.fn(async (m: string) => spenti.moduli.includes(m)),
}));
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "org-test"),
}));
vi.mock("@/modules/subscriptions/subscription.storage", () => ({
  assertStorageAvailable: vi.fn(async () => undefined),
  invalidateStorageUsed: vi.fn(),
}));
vi.mock("./file-share.repository");
// Reale di default; i test di createShareFromFile ne fissano il risultato (accesso al file già verificato).
vi.mock("@/modules/attachments/attachment.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/attachments/attachment.service")>();
  return { ...actual, getAttachmentRecord: vi.fn(actual.getAttachmentRecord) };
});
vi.mock("@/modules/attachments/attachment.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/users/user.repository");
vi.mock("@/modules/notifications/notification.service");
// bcrypt resta VERO (come nei test admin: mockare l'hashing proverebbe il
// mock). La spia su `verifyPassword` serve solo a dimostrare che lo sblocco
// confronta comunque qualcosa quando il token non esiste — il confronto a
// vuoto contro l'hash fittizio è ciò che toglie l'oracolo di timing.
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return { ...actual, verifyPassword: vi.fn(actual.verifyPassword) };
});
vi.mock("@/lib/storage", () => ({
  createStorageProvider: vi.fn(() => fakeProvider),
  generateStorageKey: vi.fn(() => "clients/c1/generata.pdf"),
  isStorageReady: vi.fn(() => true),
}));
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));

import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { generateStorageKey } from "@/lib/storage";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import type { AttachmentRecord, DirectFilePayload } from "@/modules/attachments/attachment.types";
import { getAttachmentRecord } from "@/modules/attachments/attachment.service";
import { writeAuditLog } from "@/modules/audit/audit.service";
import * as clientRepo from "@/modules/clients/client.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import * as userRepo from "@/modules/users/user.repository";
import { assertStorageAvailable } from "@/modules/subscriptions/subscription.storage";
import * as shareRepo from "./file-share.repository";
import type {
  FileShareSubmissionListItem,
  FileShareSubmissionWithShare,
} from "./file-share.repository";
import {
  addFileToShare,
  addFileToSubmissionPublic,
  assignSubmissionToClient,
  changeSharePassword,
  createShare,
  createShareFromFile,
  createSubmissionPublic,
  deleteShare,
  deleteSubmission,
  finalizeSubmissionPublic,
  getPublicShare,
  getShare,
  getShareFileForDownloadPublic,
  getShareFilesPublic,
  listShares,
  listSubmissions,
  markSubmissionReviewed,
  removeFileFromShare,
  restoreShare,
  revokeShare,
  unlockShare,
  updateShare,
} from "./file-share.service";
import type { FileShare, FileShareSubmission } from "./file-share.types";

const GIORNO_MS = 24 * 60 * 60 * 1000;

const base = {
  type: "download",
  title: "Documenti contratto",
  password: "password-lunga",
};

describe("scadenza della condivisione", () => {
  it("createShareSchema rifiuta una scadenza già passata e accetta una futura", () => {
    expect(
      createShareSchema.safeParse({ ...base, expiresAt: new Date(Date.now() - GIORNO_MS) }).success,
    ).toBe(false);
    expect(
      createShareSchema.safeParse({ ...base, expiresAt: new Date(Date.now() + GIORNO_MS) }).success,
    ).toBe(true);
  });

  it("nessuna scadenza è valida: assente in creazione, azzerata ('') in update", () => {
    expect(createShareSchema.safeParse(base).success).toBe(true);

    const azzerata = updateShareSchema.safeParse({ expiresAt: "" });
    expect(azzerata.success).toBe(true);
    expect(azzerata.success && azzerata.data.expiresAt).toBeNull();

    // Il refine vale anche in update, ma solo quando la data è valorizzata.
    expect(
      updateShareSchema.safeParse({ expiresAt: new Date(Date.now() - GIORNO_MS) }).success,
    ).toBe(false);
  });

  it("una data scelta dal calendario vale fino a FINE giornata italiana, quindi 'oggi' si può scegliere", () => {
    // Quello che manda l'`<input type="date">`: solo il giorno. Coerciato com'è
    // sarebbe la mezzanotte UTC (l'01:00/02:00 italiane) e "oggi" risulterebbe
    // sempre già passato.
    const oggi = dayKeyInTz(new Date());

    const creata = createShareSchema.safeParse({ ...base, expiresAt: oggi });
    expect(creata.success).toBe(true);
    const scadenza = creata.success ? creata.data.expiresAt! : new Date(0);
    expect(scadenza.getTime()).toBeGreaterThan(Date.now());
    // Fine giornata DI QUEL giorno, in Europe/Rome: non sconfina nel successivo.
    expect(dayKeyInTz(scadenza)).toBe(oggi);
    expect(romeHourFloat(scadenza)).toBeGreaterThan(23.9);

    // Stessa normalizzazione in modifica...
    const modificata = updateShareSchema.safeParse({ expiresAt: oggi });
    expect(modificata.success).toBe(true);
    expect(modificata.success && romeHourFloat(modificata.data.expiresAt!)).toBeGreaterThan(23.9);

    // ...e il giorno prima resta un errore: nemmeno la sua fine è futura.
    expect(
      createShareSchema.safeParse({ ...base, expiresAt: addDaysToKey(oggi, -1) }).success,
    ).toBe(false);
  });
});

// --- Service admin ---------------------------------------------------------

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
/** Default del modulo per i member: consulta le condivisioni, non le crea. */
const lettore: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { file_shares: "read" },
};

/** Hash bcrypt finto della riga già in DB: non deve finire da nessuna parte. */
const HASH_IN_DB = "$2b$10$hash-gia-salvato";

function share(over: Partial<FileShare> = {}): FileShare {
  return {
    id: "fs1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    type: "upload",
    title: "Documenti contratto",
    description: null,
    publicToken: "token-pubblico",
    passwordHash: HASH_IN_DB,
    passwordUpdatedAt: new Date("2026-01-01T00:00:00Z"),
    clientId: null,
    expiresAt: null,
    revokedAt: null,
    createdById: "o1",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

/** Byte del file caricato: devono restare fuori da log e audit. */
const BYTE_PDF = Buffer.from("%PDF-1.4\ncontenuto-riservato");

function payload(over: Partial<DirectFilePayload> = {}): DirectFilePayload {
  return {
    fileName: "contratto.pdf",
    mimeType: "application/pdf",
    size: BYTE_PDF.length,
    data: BYTE_PDF,
    ...over,
  };
}

function attachment(over: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return {
    id: "att-1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    entityType: "file_share",
    entityId: "fs1",
    fileName: "contratto.pdf",
    storageBackend: "s3",
    storageKey: "clients/c1/generata.pdf",
    fileSize: BYTE_PDF.length,
    mimeType: "application/pdf",
    uploadedById: "o1",
    folderId: null,
    clientId: "c1",
    createdAt: new Date("2026-02-01T00:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

function submission(over: Partial<FileShareSubmission> = {}): FileShareSubmission {
  return {
    id: "sub1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    shareId: "fs1",
    uploaderName: "Studio Rossi",
    message: null,
    attachmentIds: ["att-1", "att-2"],
    clientId: null,
    completedAt: new Date("2026-02-02T00:00:00Z"),
    reviewedAt: null,
    reviewedById: null,
    createdAt: new Date("2026-02-02T00:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

/** Riga dell'inbox: invio + i 4 campi della share che il repository innesta. */
function inboxRow(over: Partial<FileShareSubmission> = {}): FileShareSubmissionListItem {
  return {
    ...submission(over),
    share: { id: "fs1", title: "Documenti contratto", type: "upload", clientId: null },
  };
}

/** `findSubmissionById` porta la share COMPLETA (hash incluso): non deve uscire. */
function submissionWithShare(
  over: Partial<FileShareSubmission> = {},
): FileShareSubmissionWithShare {
  return { ...submission(over), share: share() };
}

beforeEach(() => vi.clearAllMocks());

describe("createShare", () => {
  it("genera il token del link, salva l'HASH della password e non ne lascia traccia nell'audit", async () => {
    vi.mocked(shareRepo.createShare).mockResolvedValue(share());
    const PASSWORD = "password-lunga";

    const creata = await createShare(owner, {
      type: "upload",
      title: "Documenti contratto",
      password: PASSWORD,
    });

    const data = vi.mocked(shareRepo.createShare).mock.calls[0][0];
    // crypto.randomBytes(24) in base64url = 32 caratteri dell'alfabeto url-safe.
    expect(data.publicToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(data.passwordHash).not.toBe(PASSWORD);
    expect(data.passwordHash).toMatch(/^\$2[aby]\$/);

    // L'hash resta in DB: non torna al chiamante e non entra nel registro.
    expect(creata).not.toHaveProperty("passwordHash");

    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit).toMatchObject({
      userId: "o1",
      action: "file_share.created",
      // Nome del modello come ogni altra entità del registro, NON l'entityType
      // minuscolo delle righe Attachment della share.
      entityType: "FileShare",
      entityId: "fs1",
    });
    const registrato = JSON.stringify(audit);
    expect(registrato).not.toContain(PASSWORD);
    expect(registrato).not.toContain(HASH_IN_DB);
  });

  it("senza 'manage' non si crea una condivisione, nemmeno con la lettura", async () => {
    await expect(
      createShare(lettore, { type: "upload", title: "X", password: "password-lunga" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(shareRepo.createShare).not.toHaveBeenCalled();
  });
});

describe("changeSharePassword", () => {
  it("passa dal repo che rinnova passwordUpdatedAt e audita senza valori", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share());
    vi.mocked(shareRepo.updateSharePassword).mockResolvedValue(
      share({ passwordUpdatedAt: new Date("2026-03-01T00:00:00Z") }),
    );
    const NUOVA = "nuova-password";

    await changeSharePassword(owner, "fs1", { password: NUOVA });

    // updateSharePassword (non updateShare) è l'unica che tocca passwordUpdatedAt,
    // il timbro che invalida i cookie di sblocco già in giro.
    const [id, hash] = vi.mocked(shareRepo.updateSharePassword).mock.calls[0];
    expect(id).toBe("fs1");
    expect(hash).not.toBe(NUOVA);
    expect(hash).toMatch(/^\$2[aby]\$/);

    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit.action).toBe("file_share.password_changed");
    expect(audit.before).toBeUndefined();
    expect(audit.after).toBeUndefined();
    expect(JSON.stringify(audit)).not.toContain(NUOVA);
  });
});

describe("revokeShare / restoreShare", () => {
  it("la revoca accende revokedAt, il ripristino lo azzera", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share());

    vi.mocked(shareRepo.setShareRevoked).mockResolvedValue(share({ revokedAt: new Date() }));
    await revokeShare(owner, "fs1");
    expect(vi.mocked(shareRepo.setShareRevoked).mock.calls[0]).toEqual(["fs1", expect.any(Date)]);

    vi.mocked(shareRepo.setShareRevoked).mockResolvedValue(share());
    await restoreShare(owner, "fs1");
    expect(vi.mocked(shareRepo.setShareRevoked).mock.calls[1]).toEqual(["fs1", null]);

    expect(vi.mocked(writeAuditLog).mock.calls.map((c) => c[0].action)).toEqual([
      "file_share.revoked",
      "file_share.restored",
    ]);
  });
});

describe("deleteShare", () => {
  it("su un invio cestina la condivisione e con essa i file che metteva a disposizione", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      { id: "att-1" } as never,
      { id: "att-2" } as never,
    ]);
    vi.mocked(shareRepo.softDeleteShare).mockResolvedValue(share({ deletedAt: new Date() }));

    await deleteShare(owner, "fs1");

    expect(attachmentRepo.listForEntity).toHaveBeenCalledWith("file_share", "fs1");
    expect(vi.mocked(attachmentRepo.softDelete).mock.calls.map((c) => c[0])).toEqual([
      "att-1",
      "att-2",
    ]);
    expect(shareRepo.softDeleteShare).toHaveBeenCalledWith("fs1");
    expect(vi.mocked(writeAuditLog).mock.calls[0][0].action).toBe("file_share.deleted");
  });

  it("su una richiesta file NON tocca i file ricevuti: restano nell'inbox", async () => {
    // Su una share "upload" le righe `file_share` sono quelle arrivate da
    // fuori: appartengono ai loro invii, che restano gestibili anche a link
    // cestinato. Cestinarle qui svuoterebbe le righe dell'inbox senza nessun
    // modo di recuperarle dalla UI.
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "upload" }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      { id: "ricevuto-1" } as never,
      { id: "ricevuto-2" } as never,
    ]);
    vi.mocked(shareRepo.softDeleteShare).mockResolvedValue(share({ deletedAt: new Date() }));

    await deleteShare(owner, "fs1");

    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
    expect(shareRepo.softDeleteShare).toHaveBeenCalledWith("fs1");
    expect(vi.mocked(writeAuditLog).mock.calls[0][0]).toMatchObject({
      action: "file_share.deleted",
      after: { fileCount: 0 },
    });
  });
});

describe("getShare", () => {
  it("condivisione inesistente → NotFound", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(null);
    await expect(getShare(owner, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("espone i file della share (senza dati di storage) e quanti invii sono arrivati", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share());
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      {
        id: "att-1",
        fileName: "contratto.pdf",
        fileSize: 1024,
        mimeType: "application/pdf",
        createdAt: new Date("2026-02-01T00:00:00Z"),
        storageKey: "s3/chiave/interna",
      } as never,
    ]);
    vi.mocked(shareRepo.listSubmissions).mockResolvedValue({ items: [], total: 3 });

    const dettaglio = await getShare(owner, "fs1");

    expect(attachmentRepo.listForEntity).toHaveBeenCalledWith("file_share", "fs1");
    expect(dettaglio.files).toEqual([
      {
        id: "att-1",
        fileName: "contratto.pdf",
        fileSize: 1024,
        mimeType: "application/pdf",
        createdAt: new Date("2026-02-01T00:00:00Z"),
      },
    ]);
    expect(dettaglio.submissionCount).toBe(3);
  });
});

describe("l'hash della password non esce dal service", () => {
  it("nessuna delle funzioni che restituiscono una share se lo porta dietro", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share());
    vi.mocked(shareRepo.listShares).mockResolvedValue({
      items: [{ ...share(), _count: { submissions: 0 } }],
      total: 1,
    });
    vi.mocked(shareRepo.listSubmissions).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([]);
    vi.mocked(shareRepo.updateShare).mockResolvedValue(share());
    vi.mocked(shareRepo.setShareRevoked).mockResolvedValue(share({ revokedAt: new Date() }));

    const pagina = await listShares(owner, { type: "upload" });
    const usciti = [
      ...pagina.items,
      await getShare(owner, "fs1"),
      await updateShare(owner, "fs1", { title: "Nuovo titolo" }),
      await revokeShare(owner, "fs1"),
      await restoreShare(owner, "fs1"),
    ];

    for (const record of usciti) {
      expect(record).not.toHaveProperty("passwordHash");
    }
    expect(JSON.stringify(usciti)).not.toContain(HASH_IN_DB);
  });
});

// --- File della condivisione e inbox "Ricevuti" ----------------------------

describe("createShareFromFile", () => {
  const originale = attachment({ id: "file-9", entityType: "direct", entityId: "", fileName: "offerta.pdf", clientId: "c7" });

  it("crea un invio intestato al cliente del file, con dentro una copia dei suoi byte", async () => {
    vi.mocked(getAttachmentRecord).mockResolvedValueOnce(originale);
    fakeProvider.get.mockResolvedValueOnce(BYTE_PDF);
    vi.mocked(shareRepo.createShare).mockResolvedValue(share({ type: "download", clientId: "c7" }));
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download", clientId: "c7" }));
    vi.mocked(attachmentRepo.create).mockResolvedValue(attachment());

    // Tipo e cliente passati dal form vengono ignorati: li decide il file.
    await createShareFromFile(owner, "file-9", { type: "upload", clientId: "altro", title: "Offerta", password: "password-lunga" });

    expect(vi.mocked(shareRepo.createShare).mock.calls[0]![0]).toMatchObject({ type: "download", clientId: "c7" });
    expect(vi.mocked(attachmentRepo.create).mock.calls[0]![0]).toMatchObject({
      entityType: "file_share",
      entityId: "fs1",
      fileName: "offerta.pdf",
      fileSize: BYTE_PDF.length,
    });
  });

  it("se la copia fallisce elimina il link appena creato e rilancia", async () => {
    vi.mocked(getAttachmentRecord).mockResolvedValueOnce(originale);
    fakeProvider.get.mockRejectedValueOnce(new Error("storage giù"));
    vi.mocked(shareRepo.createShare).mockResolvedValue(share({ type: "download" }));
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([]);

    await expect(
      createShareFromFile(owner, "file-9", { title: "Offerta", password: "password-lunga" }),
    ).rejects.toThrow("storage giù");
    expect(shareRepo.softDeleteShare).toHaveBeenCalledWith("fs1");
  });

  it("chi legge soltanto le condivisioni non crea link, nemmeno da un file", async () => {
    await expect(
      createShareFromFile(lettore, "file-9", { title: "Offerta", password: "password-lunga" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(getAttachmentRecord).not.toHaveBeenCalled();
  });
});

describe("addFileToShare", () => {
  it("su una condivisione di tipo richiesta non si caricano file", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "upload" }));

    await expect(addFileToShare(owner, "fs1", payload())).rejects.toBeInstanceOf(
      InvalidStateTransitionError,
    );
    // Nessun byte sullo storage e nessuna riga: il tipo si controlla PRIMA.
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(attachmentRepo.create).not.toHaveBeenCalled();
  });

  it("valida → carica → crea la riga sotto il cliente della share, senza byte nell'audit", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(
      share({ type: "download", clientId: "c1" }),
    );
    vi.mocked(attachmentRepo.create).mockResolvedValue(attachment({ id: "att-9" }));

    const file = await addFileToShare(owner, "fs1", payload());

    // Il cliente va passato a mano: resolveClientId non ha un case "file_share",
    // senza questo i file finirebbero fuori dalla cartella del cliente.
    expect(assertStorageAvailable).toHaveBeenCalledWith("org-test", BYTE_PDF.length, "member");
    expect(generateStorageKey).toHaveBeenCalledWith("org-test", "file_share", "contratto.pdf", "c1");
    expect(fakeProvider.put).toHaveBeenCalledWith(
      "clients/c1/generata.pdf",
      BYTE_PDF,
      "application/pdf",
    );
    expect(vi.mocked(attachmentRepo.create).mock.calls[0][0]).toMatchObject({
      entityType: "file_share",
      entityId: "fs1",
      clientId: "c1",
      uploadedById: "o1",
      storageKey: "clients/c1/generata.pdf",
      fileSize: BYTE_PDF.length,
      mimeType: "application/pdf",
    });
    // Prima i byte, poi la riga: una riga che punta al vuoto è peggio di un
    // oggetto orfano sul bucket.
    expect(fakeProvider.put.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(attachmentRepo.create).mock.invocationCallOrder[0],
    );

    expect(file).not.toHaveProperty("storageKey");
    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit).toMatchObject({
      action: "file_share.file_added",
      entityType: "FileShare",
      entityId: "fs1",
    });
    expect(JSON.stringify(audit)).not.toContain("contenuto-riservato");
  });

  it("un payload non ammesso non arriva mai allo storage", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download" }));

    await expect(
      addFileToShare(owner, "fs1", payload({ mimeType: "application/x-msdownload" })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(attachmentRepo.create).not.toHaveBeenCalled();
  });
});

describe("removeFileFromShare", () => {
  it("un allegato di un'altra condivisione non esiste per questa", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.findById).mockResolvedValue(attachment({ entityId: "fs2" }));

    await expect(removeFileFromShare(owner, "fs1", "att-1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
    expect(fakeProvider.delete).not.toHaveBeenCalled();
  });

  it("se lo storage non cancella i byte, la riga si cestina lo stesso", async () => {
    vi.mocked(shareRepo.findShareById).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.findById).mockResolvedValue(attachment());
    fakeProvider.delete.mockRejectedValueOnce(new Error("S3 irraggiungibile"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await removeFileFromShare(owner, "fs1", "att-1");

    expect(fakeProvider.delete).toHaveBeenCalledWith("clients/c1/generata.pdf");
    // Inghiottito ma registrato: l'oggetto rimasto sul bucket va ritrovabile.
    expect(log).toHaveBeenCalled();
    expect(attachmentRepo.softDelete).toHaveBeenCalledWith("att-1");
    expect(vi.mocked(writeAuditLog).mock.calls[0][0].action).toBe("file_share.file_removed");
    log.mockRestore();
  });
});

describe("listSubmissions", () => {
  it("risolve file e nomi cliente in batch, e la pulizia delle bozze non può far fallire la lista", async () => {
    vi.mocked(shareRepo.deleteDraftSubmissionsOlderThan).mockRejectedValue(
      new Error("pulizia fallita"),
    );
    vi.mocked(shareRepo.listSubmissions).mockResolvedValue({
      items: [
        inboxRow({ id: "sub1", attachmentIds: ["att-1", "att-2"], clientId: "c1" }),
        inboxRow({ id: "sub2", attachmentIds: ["att-3"], clientId: "c2" }),
      ],
      total: 2,
    });
    vi.mocked(attachmentRepo.findByIds).mockResolvedValue([
      attachment({ id: "att-1", fileName: "a.pdf" }),
      attachment({ id: "att-2", fileName: "b.pdf" }),
      attachment({ id: "att-3", fileName: "c.pdf" }),
    ]);
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(
      new Map([
        ["c1", "Acme Srl"],
        ["c2", "Beta Spa"],
      ]),
    );

    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const pagina = await listSubmissions(owner, { status: "", page: "1" });

    // La pulizia è stata tentata (finestra di 24h) ed è fallita: la lista arriva
    // lo stesso, con l'errore a registro.
    const cutoff = vi.mocked(shareRepo.deleteDraftSubmissionsOlderThan).mock.calls[0][0];
    expect(Date.now() - cutoff.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 5_000);
    expect(log).toHaveBeenCalled();
    log.mockRestore();

    // Una sola query per i file e una sola per i nomi: niente N+1 sulle righe.
    expect(vi.mocked(attachmentRepo.findByIds).mock.calls).toHaveLength(1);
    expect(vi.mocked(attachmentRepo.findByIds).mock.calls[0][0]).toEqual([
      "att-1",
      "att-2",
      "att-3",
    ]);
    expect(vi.mocked(clientRepo.namesByIds).mock.calls).toHaveLength(1);
    expect(vi.mocked(clientRepo.namesByIds).mock.calls[0][0]).toEqual(["c1", "c2"]);

    expect(pagina).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(pagina.items[0].files).toEqual([
      { id: "att-1", fileName: "a.pdf", fileSize: BYTE_PDF.length, mimeType: "application/pdf" },
      { id: "att-2", fileName: "b.pdf", fileSize: BYTE_PDF.length, mimeType: "application/pdf" },
    ]);
    expect(pagina.items[0].clientName).toBe("Acme Srl");
    expect(pagina.items[1].files.map((f) => f.id)).toEqual(["att-3"]);
    // La share arriva proiettata: il suo hash non può viaggiare con l'inbox.
    expect(JSON.stringify(pagina)).not.toContain(HASH_IN_DB);
  });

  it("le bozze scadute portano via i loro file: byte e righe, una volta sola", async () => {
    vi.mocked(shareRepo.deleteDraftSubmissionsOlderThan).mockResolvedValue([
      { id: "draft-1", attachmentIds: ["att-7", "att-8"] },
      // Stesso file citato da due bozze (upload concorrenti sulla stessa
      // share): deve essere cancellato UNA volta, non due.
      { id: "draft-2", attachmentIds: ["att-8", "att-9"] },
    ]);
    // Primo giro: i file orfani delle bozze. Secondo: quelli della lista (vuota).
    vi.mocked(attachmentRepo.findByIds)
      .mockResolvedValue([])
      .mockResolvedValueOnce([
        attachment({ id: "att-7", storageKey: "k7" }),
        attachment({ id: "att-8", storageKey: "k8" }),
        attachment({ id: "att-9", storageKey: "k9" }),
      ]);
    vi.mocked(shareRepo.listSubmissions).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map());

    const pagina = await listSubmissions(owner, {});

    // Gli id orfani arrivano dalle bozze cancellate, deduplicati.
    expect(vi.mocked(attachmentRepo.findByIds).mock.calls[0][0]).toEqual([
      "att-7",
      "att-8",
      "att-9",
    ]);
    expect(fakeProvider.delete).toHaveBeenCalledTimes(3);
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(1, "k7");
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(2, "k8");
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(3, "k9");
    expect(vi.mocked(attachmentRepo.softDelete).mock.calls.map((c) => c[0])).toEqual([
      "att-7",
      "att-8",
      "att-9",
    ]);
    // Prima i byte, poi le righe: una riga cestinata con i byte ancora sul
    // bucket non la ritrova più nessuno.
    expect(fakeProvider.delete.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(attachmentRepo.softDelete).mock.invocationCallOrder[0],
    );
    // La pulizia non tocca la lista: resta quella del repository.
    expect(pagina).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it("senza bozze scadute non tocca lo storage", async () => {
    vi.mocked(shareRepo.deleteDraftSubmissionsOlderThan).mockResolvedValue([]);
    vi.mocked(attachmentRepo.findByIds).mockResolvedValue([]);
    vi.mocked(shareRepo.listSubmissions).mockResolvedValue({ items: [], total: 0 });
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map());

    await listSubmissions(owner, {});

    expect(fakeProvider.delete).not.toHaveBeenCalled();
    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
  });
});

describe("markSubmissionReviewed", () => {
  it("presa in carico e ritorno tra i nuovi", async () => {
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(submissionWithShare());
    vi.mocked(attachmentRepo.findByIds).mockResolvedValue([]);
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map());
    vi.mocked(shareRepo.setSubmissionReviewed).mockResolvedValue(submission());

    await markSubmissionReviewed(owner, "sub1", true);
    expect(vi.mocked(shareRepo.setSubmissionReviewed).mock.calls[0]).toEqual([
      "sub1",
      { reviewedAt: expect.any(Date), reviewedById: "o1" },
    ]);

    await markSubmissionReviewed(owner, "sub1", false);
    expect(vi.mocked(shareRepo.setSubmissionReviewed).mock.calls[1]).toEqual([
      "sub1",
      { reviewedAt: null, reviewedById: null },
    ]);
  });
});

describe("assignSubmissionToClient", () => {
  it("un invio non ancora completato non si assegna", async () => {
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ completedAt: null }),
    );
    vi.mocked(clientRepo.exists).mockResolvedValue(true);

    await expect(
      assignSubmissionToClient(owner, "sub1", { clientId: "c1" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(shareRepo.assignSubmissionClient).not.toHaveBeenCalled();
    expect(attachmentRepo.setEntityForIds).not.toHaveBeenCalled();
  });

  it("un invio già assegnato non si riassegna: i file non cambiano padrone due volte", async () => {
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ clientId: "c1" }),
    );
    vi.mocked(clientRepo.exists).mockResolvedValue(true);

    await expect(
      assignSubmissionToClient(owner, "sub1", { clientId: "c2" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    // Niente scritture: i file restano nella cartella del primo cliente.
    expect(shareRepo.assignSubmissionClient).not.toHaveBeenCalled();
    expect(attachmentRepo.setEntityForIds).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("i file ricevuti passano sotto il cliente insieme all'invio", async () => {
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(submissionWithShare());
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(shareRepo.assignSubmissionClient).mockResolvedValue(submission({ clientId: "c1" }));
    vi.mocked(attachmentRepo.findByIds).mockResolvedValue([attachment()]);
    vi.mocked(clientRepo.namesByIds).mockResolvedValue(new Map([["c1", "Acme Srl"]]));

    const assegnato = await assignSubmissionToClient(owner, "sub1", { clientId: "c1" });

    expect(shareRepo.assignSubmissionClient).toHaveBeenCalledWith("sub1", "c1");
    // entityType, entityId e clientId cambiano INSIEME: mezzo giro lascerebbe
    // i file elencati tra quelli della share.
    expect(attachmentRepo.setEntityForIds).toHaveBeenCalledWith(["att-1", "att-2"], {
      entityType: "client",
      entityId: "c1",
      clientId: "c1",
    });
    // PRIMA i file, POI il clientId dell'invio: le due scritture non sono in
    // transazione e un invio già assegnato viene rifiutato, quindi marcare
    // per primo l'invio renderebbe irreparabile un guasto tra le due (files
    // fermi sulla share e ritentativo respinto). In quest'ordine un guasto
    // lascia l'invio non assegnato, quindi ritentabile.
    expect(
      vi.mocked(attachmentRepo.setEntityForIds).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(shareRepo.assignSubmissionClient).mock.invocationCallOrder[0],
    );
    expect(assegnato.clientId).toBe("c1");
    expect(assegnato.clientName).toBe("Acme Srl");
    // findSubmissionById porta la share INTERA: la vista la proietta ai 4
    // campi di contesto, quindi l'hash non esce da qui.
    expect(assegnato.share).toEqual({
      id: "fs1",
      title: "Documenti contratto",
      type: "upload",
      clientId: null,
    });
    expect(JSON.stringify(assegnato)).not.toContain(HASH_IN_DB);
    expect(vi.mocked(writeAuditLog).mock.calls[0][0]).toMatchObject({
      action: "file_share.submission_assigned",
      entityType: "FileShareSubmission",
      entityId: "sub1",
    });
  });
});

describe("deleteSubmission", () => {
  it("cestina l'invio e i file ricevuti, byte compresi", async () => {
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(submissionWithShare());
    vi.mocked(attachmentRepo.findByIds).mockResolvedValue([
      attachment({ id: "att-1", storageKey: "k1" }),
      attachment({ id: "att-2", storageKey: "k2" }),
    ]);
    vi.mocked(shareRepo.softDeleteSubmission).mockResolvedValue(
      submission({ deletedAt: new Date() }),
    );

    await deleteSubmission(owner, "sub1");

    expect(fakeProvider.delete).toHaveBeenCalledTimes(2);
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(1, "k1");
    expect(fakeProvider.delete).toHaveBeenNthCalledWith(2, "k2");
    expect(vi.mocked(attachmentRepo.softDelete).mock.calls.map((c) => c[0])).toEqual([
      "att-1",
      "att-2",
    ]);
    expect(shareRepo.softDeleteSubmission).toHaveBeenCalledWith("sub1");
    expect(vi.mocked(writeAuditLog).mock.calls[0][0]).toMatchObject({
      action: "file_share.submission_deleted",
      entityType: "FileShareSubmission",
      entityId: "sub1",
    });
  });
});

// --- Service pubblico (solo token, nessun actor) ---------------------------

/**
 * Prova di sblocco così come arriva dal cookie firmato: l'id della share E il
 * timbro della password (`passwordUpdatedAt`). I due campi vanno SEMPRE
 * insieme — l'id da solo direbbe "qualcuno aveva sbloccato questa share", non
 * "con la password che vale adesso".
 */
const UNLOCKED = {
  shareId: "fs1",
  pw: new Date("2026-01-01T00:00:00Z").getTime(),
};

describe("getPublicShare", () => {
  it("dice titolo e stato del link, mai i file né il cliente", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ description: "Contratti 2026", clientId: "c1" }),
    );

    const attiva = await getPublicShare("token-pubblico");
    expect(attiva).toEqual({
      title: "Documenti contratto",
      description: "Contratti 2026",
      type: "upload",
      state: "ok",
    });
    // La vista pubblica è una whitelist: niente file (si vedono solo dopo lo
    // sblocco), niente cliente, niente hash o token di altre share.
    expect(JSON.stringify(attiva)).not.toContain(HASH_IN_DB);
    expect(JSON.stringify(attiva)).not.toContain("c1");

    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ revokedAt: new Date() }),
    );
    expect((await getPublicShare("token-pubblico")).state).toBe("revoked");

    // Scaduta: NON lancia — la pagina deve poter mostrare l'Esito "Link scaduto".
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ expiresAt: new Date(Date.now() - GIORNO_MS) }),
    );
    expect((await getPublicShare("token-pubblico")).state).toBe("expired");
  });

  it("token inesistente → NotFound", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(null);
    await expect(getPublicShare("inventato")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("con le condivisioni spente dall'azienda il link non esiste più", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share());
    spenti.moduli = ["file_shares"];
    try {
      await expect(getPublicShare("token-pubblico")).rejects.toBeInstanceOf(NotFoundError);
      await expect(getShareFilesPublic("token-pubblico", UNLOCKED)).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      spenti.moduli = [];
    }
  });
});

describe("unlockShare", () => {
  it("apre con la password giusta; errata e token inesistente sono indistinguibili", async () => {
    const hash = await hashPassword("password-giusta");
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ passwordHash: hash, expiresAt: new Date(Date.now() + GIORNO_MS) }),
    );

    // Successo: i tre dati che servono al cookie firmato (id, timbro password,
    // scadenza del link per accorciare la durata del cookie).
    const sbloccata = await unlockShare("token-pubblico", {
      password: "password-giusta",
    });
    expect(sbloccata.shareId).toBe("fs1");
    expect(sbloccata.passwordUpdatedAt).toEqual(new Date("2026-01-01T00:00:00Z"));
    expect(sbloccata.expiresAt).toBeInstanceOf(Date);
    expect(sbloccata).not.toHaveProperty("passwordHash");
    expect(sbloccata).not.toHaveProperty("publicToken");

    const errata = await unlockShare("token-pubblico", {
      password: "password-sbagliata",
    }).catch((e: unknown) => e);
    expect(errata).toBeInstanceOf(UnauthorizedError);

    vi.mocked(verifyPassword).mockClear();
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(null);
    const inesistente = await unlockShare("inventato", {
      password: "password-sbagliata",
    }).catch((e: unknown) => e);

    // Stesso errore e stesso messaggio: chi prova le password non deve poter
    // dedurre quali token esistono.
    expect(inesistente).toBeInstanceOf(UnauthorizedError);
    expect((inesistente as UnauthorizedError).message).toBe(
      (errata as UnauthorizedError).message,
    );
    // E il confronto avviene COMUNQUE, contro un hash fittizio: senza, il ramo
    // "token inesistente" tornerebbe subito e il tempo di risposta sarebbe
    // l'oracolo.
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    const [tentata, controHash] = vi.mocked(verifyPassword).mock.calls[0];
    expect(tentata).toBe("password-sbagliata");
    expect(controHash).toMatch(/^\$2[aby]\$/);
    expect(controHash).not.toBe(hash);
  });
});

describe("download pubblico", () => {
  it("elenca i file e ne serve i byte, senza far uscire la chiave di storage", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      attachment({ id: "att-1", fileName: "contratto.pdf", storageKey: "s3/chiave/interna" }),
    ]);
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      attachment({ id: "att-1", storageKey: "s3/chiave/interna" }),
    );

    const elenco = await getShareFilesPublic("token-pubblico", UNLOCKED);
    expect(attachmentRepo.listForEntity).toHaveBeenCalledWith("file_share", "fs1");
    expect(elenco).toEqual([
      {
        id: "att-1",
        fileName: "contratto.pdf",
        fileSize: BYTE_PDF.length,
        mimeType: "application/pdf",
      },
    ]);

    const scaricato = await getShareFileForDownloadPublic(
      "token-pubblico",
      UNLOCKED,
      "att-1",
    );
    expect(fakeProvider.get).toHaveBeenCalledWith("s3/chiave/interna");
    expect(scaricato.data).toEqual(Buffer.from("x"));
    expect(scaricato.file).not.toHaveProperty("storageKey");
    expect(JSON.stringify(elenco)).not.toContain("s3/chiave/interna");
  });

  it("su una richiesta file il tipo non si rivela: NotFound, non 'tipo sbagliato'", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "upload" }));

    await expect(getShareFilesPublic("token-pubblico", UNLOCKED)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(attachmentRepo.listForEntity).not.toHaveBeenCalled();
  });

  it("un allegato di un'altra condivisione non esiste per questo link", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "download" }));
    vi.mocked(attachmentRepo.findById).mockResolvedValue(attachment({ entityId: "fs2" }));

    await expect(
      getShareFileForDownloadPublic("token-pubblico", UNLOCKED, "att-1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });
});

describe("prova di sblocco", () => {
  it("cookie di un'altra share o precedente al cambio password → PermissionDenied", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "download" }));

    await expect(
      getShareFilesPublic("token-pubblico", { ...UNLOCKED, shareId: "fs2" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // Password reimpostata dopo l'emissione del cookie: il timbro non torna.
    await expect(
      getShareFilesPublic("token-pubblico", { ...UNLOCKED, pw: UNLOCKED.pw - 1 }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    expect(attachmentRepo.listForEntity).not.toHaveBeenCalled();
  });

  it("link revocato o scaduto: nessuna funzione post-sblocco risponde", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "download", revokedAt: new Date() }),
    );
    await expect(
      getShareFilesPublic("token-pubblico", UNLOCKED),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);

    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "download", expiresAt: new Date(Date.now() - GIORNO_MS) }),
    );
    await expect(
      getShareFilesPublic("token-pubblico", UNLOCKED),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);

    expect(attachmentRepo.listForEntity).not.toHaveBeenCalled();
  });
});

describe("createSubmissionPublic", () => {
  it("apre l'invio sulla richiesta, ereditando il cliente della share", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "upload", clientId: "c1" }),
    );
    vi.mocked(shareRepo.createSubmission).mockResolvedValue(
      submission({ id: "sub9", completedAt: null }),
    );

    const aperto = await createSubmissionPublic("token-pubblico", UNLOCKED, {
      uploaderName: "  Studio Rossi  ",
      message: "Ecco i documenti",
    });

    expect(shareRepo.createSubmission).toHaveBeenCalledWith({
      shareId: "fs1",
      uploaderName: "Studio Rossi",
      message: "Ecco i documenti",
      clientId: "c1",
    });
    // Solo l'id: l'esterno non deve ricevere nient'altro della riga.
    expect(aperto).toEqual({ submissionId: "sub9" });
  });

  it("su una condivisione di tipo invio non si aprono invii", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "download" }));

    await expect(
      createSubmissionPublic("token-pubblico", UNLOCKED, { uploaderName: "Tizio" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(shareRepo.createSubmission).not.toHaveBeenCalled();
  });
});

describe("addFileToSubmissionPublic", () => {
  it("valida → carica → crea la riga → la aggancia all'invio, senza autore", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "upload", clientId: "c1" }),
    );
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ completedAt: null, attachmentIds: [] }),
    );
    vi.mocked(attachmentRepo.create).mockResolvedValue(attachment({ id: "att-9" }));
    vi.mocked(shareRepo.pushSubmissionAttachmentId).mockResolvedValue(submission());

    const caricato = await addFileToSubmissionPublic(
      "token-pubblico",
      UNLOCKED,
      "sub1",
      payload(),
    );

    // Stessa pipeline dell'upload interno (storeShareFile): l'esterno non può
    // avere controlli più deboli, e lo spazio si controlla con il messaggio per chi non e' dell'azienda.
    expect(assertStorageAvailable).toHaveBeenCalledWith("org-test", BYTE_PDF.length, "external");
    expect(generateStorageKey).toHaveBeenCalledWith("org-test", "file_share", "contratto.pdf", "c1");
    expect(fakeProvider.put).toHaveBeenCalledWith(
      "clients/c1/generata.pdf",
      BYTE_PDF,
      "application/pdf",
    );
    expect(vi.mocked(attachmentRepo.create).mock.calls[0][0]).toMatchObject({
      entityType: "file_share",
      entityId: "fs1",
      clientId: "c1",
      // Nessun utente interno ha caricato questo file.
      uploadedById: null,
    });
    expect(shareRepo.pushSubmissionAttachmentId).toHaveBeenCalledWith("sub1", "att-9");
    // Byte → riga → puntatore sull'invio: un id agganciato a una riga che non
    // c'è renderebbe l'invio incompletabile.
    expect(fakeProvider.put.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(attachmentRepo.create).mock.invocationCallOrder[0],
    );
    expect(vi.mocked(attachmentRepo.create).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(shareRepo.pushSubmissionAttachmentId).mock.invocationCallOrder[0],
    );

    expect(caricato).toEqual({
      attachmentId: "att-9",
      fileName: "contratto.pdf",
      fileSize: BYTE_PDF.length,
    });
  });

  it("un invio già completato non accetta altri file", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "upload" }));
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(submissionWithShare());

    await expect(
      addFileToSubmissionPublic("token-pubblico", UNLOCKED, "sub1", payload()),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(shareRepo.pushSubmissionAttachmentId).not.toHaveBeenCalled();
  });

  it("un invio di un'altra condivisione non esiste per questo link", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "upload" }));
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ shareId: "fs2", completedAt: null }),
    );

    await expect(
      addFileToSubmissionPublic("token-pubblico", UNLOCKED, "sub1", payload()),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });

  it("oltre il tetto di file per invio non si carica più nulla", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "upload" }));
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({
        completedAt: null,
        attachmentIds: Array.from(
          { length: MAX_SUBMISSION_FILES },
          (_, i) => `att-${i}`,
        ),
      }),
    );

    await expect(
      addFileToSubmissionPublic("token-pubblico", UNLOCKED, "sub1", payload()),
    ).rejects.toBeInstanceOf(ValidationError);
    // Il tetto si controlla PRIMA dello storage: altrimenti i byte dell'11°
    // file resterebbero sul bucket senza riga che li citi.
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(attachmentRepo.create).not.toHaveBeenCalled();
  });
});

describe("finalizeSubmissionPublic", () => {
  it("un invio senza file non si completa", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(share({ type: "upload" }));
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ completedAt: null, attachmentIds: [] }),
    );

    await expect(
      finalizeSubmissionPublic("token-pubblico", UNLOCKED, "sub1"),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(shareRepo.completeSubmission).not.toHaveBeenCalled();
    expect(notifyUsers).not.toHaveBeenCalled();
  });

  it("completa, sposta i file sotto il cliente e avvisa tutti gli utenti attivi", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "upload", clientId: "c1" }),
    );
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ completedAt: null, message: "Ecco i documenti" }),
    );
    vi.mocked(shareRepo.completeSubmission).mockResolvedValue(
      submission({ clientId: "c1" }),
    );
    vi.mocked(userRepo.listUsers).mockResolvedValue([
      { id: "u1", isActive: true } as never,
      // Disattivato: non deve comparire tra i destinatari.
      { id: "u2", isActive: false } as never,
      { id: "u3", isActive: true } as never,
    ]);

    const esito = await finalizeSubmissionPublic("token-pubblico", UNLOCKED, "sub1");

    expect(esito).toEqual({ fileCount: 2 });
    expect(shareRepo.completeSubmission).toHaveBeenCalledWith("sub1", { clientId: "c1" });
    // La share ha un cliente: i file ricevuti ci finiscono sotto subito, con i
    // tre campi che si spostano insieme (stesso meccanismo dell'assegnazione).
    expect(attachmentRepo.setEntityForIds).toHaveBeenCalledWith(["att-1", "att-2"], {
      entityType: "client",
      entityId: "c1",
      clientId: "c1",
    });

    const [evento, opts] = vi.mocked(notifyUsers).mock.calls[0];
    expect(evento).toEqual({
      type: "file_share_submission_received",
      submissionId: "sub1",
      shareId: "fs1",
      shareTitle: "Documenti contratto",
      uploaderName: "Studio Rossi",
      fileCount: 2,
      snippet: "Ecco i documenti",
      inboxUrl: expect.stringMatching(
        /^https?:\/\/.+\/dashboard\/condivisioni\?tab=ricevuti$/,
      ),
      recipientUserIds: ["u1", "u3"],
    });
    // Nessun actorId: chi emette è un esterno senza account, e passarlo
    // escluderebbe silenziosamente quell'utente dai destinatari.
    expect(opts).toBeUndefined();

    const audit = vi.mocked(writeAuditLog).mock.calls[0][0];
    expect(audit).toMatchObject({
      userId: null,
      channel: "public",
      action: "file_share.submission_received",
      entityType: "FileShareSubmission",
      entityId: "sub1",
    });
  });

  it("senza cliente niente spostamento, e una notifica che lancia non fa fallire l'invio", async () => {
    vi.mocked(shareRepo.findShareByToken).mockResolvedValue(
      share({ type: "upload", clientId: null }),
    );
    vi.mocked(shareRepo.findSubmissionById).mockResolvedValue(
      submissionWithShare({ completedAt: null }),
    );
    vi.mocked(shareRepo.completeSubmission).mockResolvedValue(submission());
    vi.mocked(userRepo.listUsers).mockResolvedValue([{ id: "u1", isActive: true } as never]);
    vi.mocked(notifyUsers).mockRejectedValue(new Error("campanella rotta"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    // I file sono già arrivati: l'invio è completato comunque.
    await expect(
      finalizeSubmissionPublic("token-pubblico", UNLOCKED, "sub1"),
    ).resolves.toEqual({ fileCount: 2 });

    expect(shareRepo.completeSubmission).toHaveBeenCalledWith("sub1", {
      clientId: undefined,
    });
    // Share generica: i file restano sotto la share finché l'inbox non li
    // assegna a un cliente.
    expect(attachmentRepo.setEntityForIds).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    expect(vi.mocked(writeAuditLog).mock.calls[0][0].action).toBe(
      "file_share.submission_received",
    );
    log.mockRestore();
  });
});

describe("listShares", () => {
  it("valida la query, delega al repository e ricompone la paginazione", async () => {
    vi.mocked(shareRepo.listShares).mockResolvedValue({ items: [], total: 42 });

    const pagina = await listShares(lettore, { type: "upload", page: "2", state: "" });

    expect(shareRepo.listShares).toHaveBeenCalledWith(
      expect.objectContaining({ type: "upload", page: 2, pageSize: 20, state: "all" }),
    );
    // Il repository ritorna {items,total}: page/pageSize li rimette il service,
    // così la shape è quella dei service fratelli (PaginatedClients & co.).
    expect(pagina).toEqual({ items: [], total: 42, page: 2, pageSize: 20 });
  });
});
