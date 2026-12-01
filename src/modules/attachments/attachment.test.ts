import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

// Backend "local" apposta: la riga deve prendere quello del provider, non uno fisso.
const fakeProvider = {
  backend: "local" as const,
  put: vi.fn(() => Promise.resolve()),
  get: vi.fn(() => Promise.resolve(Buffer.from("x"))),
  delete: vi.fn(() => Promise.resolve()),
  getUrl: vi.fn(() => null),
};

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "org-test"),
}));
vi.mock("./attachment.repository");
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.storage", () => ({
  assertStorageAvailable: vi.fn(async () => undefined),
  getStorageUsedBytes: vi.fn(async () => 110),
  invalidateStorageUsed: vi.fn(),
}));
vi.mock("@/modules/tasks/task.repository");
vi.mock("@/modules/notes/note.repository");
vi.mock("@/modules/file-folders/file-folder.service");
vi.mock("@/lib/storage", () => ({
  createStorageProvider: vi.fn(() => fakeProvider),
  generateStorageKey: vi.fn(() => "client/abc.pdf"),
}));

import * as attachmentRepo from "./attachment.repository";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { assertStorageAvailable, invalidateStorageUsed } from "@/modules/subscriptions/subscription.storage";
import * as noteRepo from "@/modules/notes/note.repository";
import * as taskRepo from "@/modules/tasks/task.repository";
import { listFileFolders } from "@/modules/file-folders/file-folder.service";
import { generateStorageKey } from "@/lib/storage";
import {
  deleteAttachment,
  getAttachmentForDownload,
  getAttachmentRecord,
  getStorageTotal,
  getStorageUsage,
  listAllFiles,
  listAttachments,
  moveFileToFolder,
  renameFile,
  uploadAttachment,
  uploadDirectFile,
} from "./attachment.service";
import {
  ALLOWED_MIME_TYPES,
  listFilesQuerySchema,
  MIME_GROUPS,
  moveFileSchema,
  uploadDirectFileSchema,
} from "./attachment.schema";
import type { AttachmentRecord } from "./attachment.types";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";
import type { TaskData } from "@/modules/tasks/task.types";

/** Task minimo per pilotare canAccessTask nei mock (solo owner/assignee contano). */
function taskWith(ownerId: string | null, assignedToId: string | null = null): TaskData {
  return { ownerId, assignedToId } as unknown as TaskData;
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function baseInput() {
  return {
    entityType: "client",
    entityId: "c1",
    fileName: "contratto.pdf",
    mimeType: "application/pdf",
    size: 1024,
    // Deve iniziare con la firma magic bytes "%PDF" per superare il
    // controllo di corrispondenza contenuto/mimeType dichiarato.
    data: Buffer.from("%PDF-1.4\nhello"),
  };
}

function record(over: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return {
    id: "a1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    entityType: "client",
    entityId: "c1",
    fileName: "contratto.pdf",
    storageBackend: "s3",
    storageKey: "client/abc.pdf",
    fileSize: 1024,
    mimeType: "application/pdf",
    uploadedById: "o1",
    folderId: null,
    clientId: "c1",
    createdAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

/** Cartella file minima per pilotare la visibilità nei mock. */
function folder(id: string): FileFolderData {
  return {
    id,
    name: id,
    parentId: null,
    createdById: "o1",
    sortOrder: 0,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Default "nessuna cartella visibile / nessun allegato collegato": ogni test
  // che ha bisogno del contrario lo dichiara esplicitamente.
  vi.mocked(listFileFolders).mockResolvedValue([]);
  vi.mocked(attachmentRepo.listLinkedEntityIds).mockResolvedValue([]);
  vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set());
  vi.mocked(getEntitlements).mockResolvedValue({ limits: { storageBytes: null } } as never);
});

describe("uploadAttachment, spazio", () => {
  it("controlla lo spazio prima di scrivere sullo storage e invalida la somma dopo", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(record());
    vi.mocked(attachmentRepo.resolveClientId).mockResolvedValue(null);
    await uploadAttachment(owner, baseInput());
    expect(assertStorageAvailable).toHaveBeenCalledWith("org-test", expect.any(Number));
    expect(vi.mocked(assertStorageAvailable).mock.invocationCallOrder[0]).toBeLessThan(
      fakeProvider.put.mock.invocationCallOrder[0],
    );
    expect(invalidateStorageUsed).toHaveBeenCalledWith("org-test");
  });

  it("se lo spazio non c'e' non scrive ne' sullo storage ne' nel database", async () => {
    vi.mocked(assertStorageAvailable).mockRejectedValueOnce(new Error("pieno"));
    vi.mocked(attachmentRepo.resolveClientId).mockResolvedValue(null);
    await expect(uploadAttachment(owner, baseInput())).rejects.toThrow("pieno");
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(attachmentRepo.create).not.toHaveBeenCalled();
  });
});

describe("uploadAttachment", () => {
  it("member non può caricare", async () => {
    await expect(uploadAttachment(member, baseInput())).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("rifiuta contenuto i cui magic bytes non corrispondono al mimeType dichiarato", async () => {
    await expect(
      uploadAttachment(owner, {
        ...baseInput(),
        mimeType: "image/png",
        data: Buffer.from("questo non è un png"),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("accetta mimeType testuali (txt/csv) senza controllo dei magic bytes", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(
      record({ mimeType: "text/csv" }),
    );
    await expect(
      uploadAttachment(owner, {
        ...baseInput(),
        mimeType: "text/csv",
        fileName: "dati.csv",
        data: Buffer.from("a,b,c\n1,2,3"),
      }),
    ).resolves.toBeDefined();
  });

  it("SVG: salva i byte sanificati e la loro dimensione, non quelli ricevuti", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(
      record({ mimeType: "image/svg+xml" }),
    );
    const sporco = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="1"/></svg>',
    );
    await uploadAttachment(owner, {
      ...baseInput(),
      mimeType: "image/svg+xml",
      fileName: "logo.svg",
      data: sporco,
      size: sporco.length,
    });

    const salvato = (fakeProvider.put.mock.calls[0] as unknown[])[1] as Buffer;
    expect(salvato.toString()).not.toContain("script");
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: "image/svg+xml",
        fileSize: salvato.byteLength,
      }),
    );
  });

  it("SVG dichiarato ma contenuto non SVG: rifiutato", async () => {
    await expect(
      uploadAttachment(owner, {
        ...baseInput(),
        mimeType: "image/svg+xml",
        data: Buffer.from("<html><script>alert(1)</script></html>"),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });

  it("owner carica: salva su storage e crea record", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(record());
    const result = await uploadAttachment(owner, baseInput());
    expect(fakeProvider.put).toHaveBeenCalledOnce();
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        storageBackend: "local",
        storageKey: "client/abc.pdf",
      }),
    );
    expect(result.id).toBe("a1");
  });

  it("usa il clientId risolto dall'entità per la cartella", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(record());
    vi.mocked(attachmentRepo.resolveClientId).mockResolvedValue("c1");
    await uploadAttachment(owner, {
      ...baseInput(),
      entityType: "project",
      entityId: "p1",
    });
    expect(attachmentRepo.resolveClientId).toHaveBeenCalledWith("project", "p1");
    expect(generateStorageKey).toHaveBeenCalledWith(
      "org-test",
      "project",
      "contratto.pdf",
      "c1",
    );
  });

  it("entità non legata a un cliente: raggruppata per tipo (clientId undefined)", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(record());
    vi.mocked(attachmentRepo.resolveClientId).mockResolvedValue(null);
    await uploadAttachment(owner, {
      ...baseInput(),
      entityType: "lead",
      entityId: "l1",
    });
    expect(generateStorageKey).toHaveBeenCalledWith(
      "org-test",
      "lead",
      "contratto.pdf",
      undefined,
    );
  });

  it("clientId esplicito ha priorità e salta la risoluzione", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(record());
    await uploadAttachment(owner, { ...baseInput(), clientId: "explicit" });
    expect(attachmentRepo.resolveClientId).not.toHaveBeenCalled();
    expect(generateStorageKey).toHaveBeenCalledWith(
      "org-test",
      "client",
      "contratto.pdf",
      "explicit",
    );
  });
});

describe("normalizzazione MIME all'upload", () => {
  it("gli alias zip di Windows vengono normalizzati a application/zip", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(
      record({ fileName: "archivio.zip", mimeType: "application/zip" }),
    );
    await uploadAttachment(owner, {
      ...baseInput(),
      fileName: "archivio.zip",
      mimeType: "application/x-zip-compressed",
      data: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
    });
    expect(fakeProvider.put).toHaveBeenCalledWith(
      "client/abc.pdf",
      expect.anything(),
      "application/zip",
    );
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "application/zip" }),
    );
  });

  it("un tipo fuori whitelist resta rifiutato", async () => {
    await expect(
      uploadAttachment(owner, {
        ...baseInput(),
        fileName: "malware.exe",
        mimeType: "application/x-msdownload",
        data: Buffer.from("MZ..."),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });

  it("normalizza gli alias anche sui caricamenti diretti (storage e riga)", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(
      directRecord({ fileName: "archivio.zip", mimeType: "application/zip" }),
    );
    await uploadDirectFile(owner, { folderId: "" }, {
      ...baseInput(),
      fileName: "archivio.zip",
      mimeType: "application/x-zip-compressed",
      data: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
    });
    expect(fakeProvider.put).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "application/zip",
    );
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "application/zip" }),
    );
  });

  it("l'alias non elude i magic bytes: contenuto non-zip rifiutato", async () => {
    await expect(
      uploadAttachment(owner, {
        ...baseInput(),
        fileName: "finto.zip",
        mimeType: "application/x-zip-compressed",
        data: Buffer.from("non è un archivio"),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });
});

// PNG minimo che supera il controllo magic bytes.
const pngInput = () => ({
  ...baseInput(),
  entityType: "note",
  entityId: "n1",
  fileName: "canvas.png",
  mimeType: "image/png",
  data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
});

describe("uploadAttachment su note (controllo per-item)", () => {
  it("member può caricare su una propria nota privata (niente permesso modulo)", async () => {
    vi.mocked(attachmentRepo.findNoteVisibility).mockResolvedValue({
      authorId: member.id,
      isPublic: false,
      allowedViewerIds: [],
    });
    vi.mocked(attachmentRepo.create).mockResolvedValue(
      record({ entityType: "note", entityId: "n1" }),
    );
    await expect(uploadAttachment(member, pngInput())).resolves.toBeDefined();
  });

  it("nota inesistente o nel cestino: NotFoundError", async () => {
    vi.mocked(attachmentRepo.findNoteVisibility).mockResolvedValue(null);
    await expect(uploadAttachment(member, pngInput())).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("deleteAttachment", () => {
  it("cancella dallo storage e fa soft delete", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(record());
    vi.mocked(attachmentRepo.softDelete).mockResolvedValue(
      record({ deletedAt: new Date() }),
    );
    await deleteAttachment(owner, "a1");
    expect(fakeProvider.delete).toHaveBeenCalledWith("client/abc.pdf");
    expect(attachmentRepo.softDelete).toHaveBeenCalledWith("a1");
  });

  it("nota privata altrui: PermissionDeniedError anche per owner in upload e delete (privacy vera)", async () => {
    vi.mocked(attachmentRepo.findNoteVisibility).mockResolvedValue({
      authorId: "qualcun-altro",
      isPublic: false,
      allowedViewerIds: [],
    });
    await expect(uploadAttachment(owner, pngInput())).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );

    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "note", entityId: "n1" }),
    );
    await expect(deleteAttachment(owner, "a1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(fakeProvider.delete).not.toHaveBeenCalled();
    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
  });
});

describe("autorizzazione per-entità su lista/download", () => {
  it("member elenca gli allegati di un task pubblico", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(taskWith(null));
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([
      record({ entityType: "task", entityId: "t1" }),
    ]);
    const list = await listAttachments(member, "task", "t1");
    expect(list).toHaveLength(1);
  });

  it("member NON elenca gli allegati di un task privato altrui → NotFound", async () => {
    vi.mocked(taskRepo.findById).mockResolvedValue(taskWith("o2"));
    await expect(listAttachments(member, "task", "t1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(attachmentRepo.listForEntity).not.toHaveBeenCalled();
  });

  it("member NON scarica l'allegato di un task privato altrui → NotFound, niente storage", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "task", entityId: "t1" }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(taskWith("o2"));
    await expect(getAttachmentForDownload(member, "a1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("owner scarica l'allegato di un task privato altrui (bypass manage)", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "task", entityId: "t1" }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(taskWith("o2"));
    const { record: r } = await getAttachmentForDownload(owner, "a1");
    expect(r.id).toBe("a1");
    expect(fakeProvider.get).toHaveBeenCalledOnce();
  });
});

describe("gate per-entità: ogni tipo collegato ha la sua regola", () => {
  const senzaModuli: AuthUser = {
    id: "m9", role: Role.member, isActive: true,
    moduleAccess: {
      attachments: "manage",
      clients: "none", leads: "none", projects: "none",
      quotes: "none", invoices: "none",
    },
  };

  it("con 'manage' sugli allegati ma nessun accesso all'entità: download negato", async () => {
    // Il permesso sul modulo allegati non deve fare da chiave universale.
    for (const t of ["client", "lead", "project", "quote", "invoice"] as const) {
      vi.mocked(attachmentRepo.findById).mockResolvedValue(
        record({ entityType: t, entityId: "x1" }),
      );
      await expect(getAttachmentForDownload(senzaModuli, "a1")).rejects.toBeInstanceOf(
        NotFoundError,
      );
    }
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("con accesso all'entità il download passa", async () => {
    const conAccesso: AuthUser = {
      ...senzaModuli,
      moduleAccess: { attachments: "manage", clients: "read" },
    };
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "client", entityId: "c1" }),
    );
    await expect(getAttachmentForDownload(conAccesso, "a1")).resolves.toBeDefined();
  });

  it("entityType fuori dai valori ammessi: fail-closed, nessun accesso allo storage", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "corrotto", entityId: "x1" }),
    );
    await expect(getAttachmentForDownload(owner, "a1")).rejects.toThrow();
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("upload su un'entità economica senza accesso al modulo relativo: negato", async () => {
    const conAllegati: AuthUser = {
      ...senzaModuli,
      moduleAccess: { attachments: "write", invoices: "none" },
    };
    await expect(
      uploadAttachment(conAllegati, { ...baseInput(), entityType: "invoice", entityId: "i1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });

  it("allegato inesistente → NotFound prima di ogni controllo di entità", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(null);
    await expect(getAttachmentForDownload(owner, "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  // Riga incoerente (solo uno dei due campi valorizzato): né file diretto né
  // file di un'entità, nessun percorso sa autorizzarla → fail-closed.
  it.each([
    ["download", getAttachmentForDownload],
    ["delete", deleteAttachment],
  ])("allegato con entità a metà → NotFound su %s", async (_nome, azione) => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "client", entityId: null, clientId: null }),
    );
    await expect(azione(owner, "a1")).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.get).not.toHaveBeenCalled();
    expect(fakeProvider.delete).not.toHaveBeenCalled();
    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
  });
});

describe("gate per-entità: condivisioni file (entityType 'file_share')", () => {
  /** Riga Attachment che appartiene a una condivisione. */
  const fileDiShare = () =>
    record({ entityType: "file_share", entityId: "s1", clientId: null });

  it("con 'read' sulle condivisioni: elenca i file della share", async () => {
    vi.mocked(attachmentRepo.listForEntity).mockResolvedValue([fileDiShare()]);
    const list = await listAttachments(shareActor("read"), "file_share", "s1");
    expect(list).toHaveLength(1);
    expect(attachmentRepo.listForEntity).toHaveBeenCalledWith("file_share", "s1", undefined);
  });

  it("senza il modulo condivisioni: NotFound su lista e download, niente storage", async () => {
    await expect(
      listAttachments(shareActor("none"), "file_share", "s1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(attachmentRepo.listForEntity).not.toHaveBeenCalled();

    vi.mocked(attachmentRepo.findById).mockResolvedValue(fileDiShare());
    await expect(
      getAttachmentForDownload(shareActor("none"), "a1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("modifica: 'read' sulle condivisioni non basta, serve 'manage'", async () => {
    const input = { ...baseInput(), entityType: "file_share", entityId: "s1" };
    await expect(
      uploadAttachment(shareActor("read", "write"), input),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.put).not.toHaveBeenCalled();

    vi.mocked(attachmentRepo.create).mockResolvedValue(fileDiShare());
    await expect(
      uploadAttachment(shareActor("manage", "write"), input),
    ).resolves.toBeDefined();
  });
});

describe("gate per-entità: candidati (entityType 'candidate')", () => {
  const candidateActor = (candidates: "read" | "write"): AuthUser => ({
    id: "m3",
    role: Role.member,
    isActive: true,
    moduleAccess: { attachments: "write", candidates },
  });
  const input = () => ({ ...baseInput(), entityType: "candidate", entityId: "c1" });

  it("il CV lo aggiunge solo chi può modificare i candidati", async () => {
    await expect(uploadAttachment(candidateActor("read"), input())).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.put).not.toHaveBeenCalled();

    vi.mocked(attachmentRepo.create).mockResolvedValue(
      record({ entityType: "candidate", entityId: "c1", clientId: null }),
    );
    await expect(uploadAttachment(candidateActor("write"), input())).resolves.toBeDefined();
  });

  it("senza il modulo candidati: NotFound sull'elenco", async () => {
    await expect(listAttachments(memberWith("read"), "candidate", "c1")).rejects.toBeInstanceOf(NotFoundError);
  });
});

/** Riga di file diretto (nessuna entità collegata), in cartella o in radice. */
function directRecord(over: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return record({
    entityType: null,
    entityId: null,
    clientId: null,
    folderId: null,
    storageKey: "files/abc.pdf",
    ...over,
  });
}

/** Member con livello esplicito sul modulo allegati (il default di ruolo è "read"). */
function memberWith(level: "none" | "read" | "write" | "manage", id = "m1"): AuthUser {
  return { id, role: Role.member, isActive: true, moduleAccess: { attachments: level } };
}

/**
 * Member con livelli espliciti su condivisioni E allegati: sui file di una
 * share i due moduli si sommano (barriera del modulo allegati + accesso alle
 * condivisioni), quindi vanno pilotati entrambi per isolare ciò che si misura.
 */
function shareActor(
  fileShares: "none" | "read" | "write" | "manage",
  attachments: "none" | "read" | "write" | "manage" = "read",
): AuthUser {
  return {
    id: "m2",
    role: Role.member,
    isActive: true,
    moduleAccess: { attachments, file_shares: fileShares },
  };
}

describe("uploadDirectFile", () => {
  it("carica in radice: chiave files/, riga senza entità né cliente", async () => {
    vi.mocked(attachmentRepo.create).mockResolvedValue(directRecord());
    await uploadDirectFile(owner, { folderId: "" }, baseInput());
    expect(generateStorageKey).toHaveBeenCalledWith("org-test", null, "contratto.pdf");
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: null,
        entityId: null,
        clientId: null,
        folderId: null,
        uploadedById: owner.id,
      }),
    );
  });

  it("carica in una cartella visibile", async () => {
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    vi.mocked(attachmentRepo.create).mockResolvedValue(directRecord({ folderId: "f1" }));
    await uploadDirectFile(owner, { folderId: "f1" }, baseInput());
    expect(attachmentRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "f1" }),
    );
  });

  it("cartella non raggiungibile (privata altrui): NotFound, niente upload", async () => {
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    await expect(
      uploadDirectFile(owner, { folderId: "privata" }, baseInput()),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
    expect(attachmentRepo.create).not.toHaveBeenCalled();
  });

  it("senza 'write' sul modulo: PermissionDenied", async () => {
    await expect(
      uploadDirectFile(memberWith("read"), { folderId: null }, baseInput()),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });

  it("riusa la pipeline di validazione dell'upload su entità", async () => {
    await expect(
      uploadDirectFile(owner, { folderId: null }, { ...baseInput(), mimeType: "application/x-sh" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(fakeProvider.put).not.toHaveBeenCalled();
  });
});

describe("listAllFiles — filtri di sicurezza", () => {
  /** Clausola di visibilità che il service passa al repository. */
  async function visibilityOf(actor: AuthUser) {
    vi.mocked(attachmentRepo.listAll).mockResolvedValue({
      items: [], total: 0, page: 1, pageSize: 20,
    });
    await listAllFiles(actor, {});
    return vi.mocked(attachmentRepo.listAll).mock.calls[0][0];
  }

  it("senza 'read' sul modulo: PermissionDenied, nessuna query", async () => {
    await expect(listAllFiles(memberWith("none"), {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(attachmentRepo.listAll).not.toHaveBeenCalled();
  });

  it("preventivi e fatture solo con 'manage' sugli allegati", async () => {
    // Elenchi scritti a mano (mai derivati da ATTACHMENT_ENTITY_TYPES): un tipo
    // nuovo nel registro dev'essere una scelta esplicita anche qui.
    // "file_share" c'è perché il default di ruolo su file_shares è "read".
    expect((await visibilityOf(memberWith("read"))).OR).toContainEqual({
      entityType: { in: ["client", "lead", "project", "file_share"] },
    });
    vi.clearAllMocks();
    vi.mocked(listFileFolders).mockResolvedValue([]);
    vi.mocked(attachmentRepo.listLinkedEntityIds).mockResolvedValue([]);
    vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set());
    expect((await visibilityOf(owner)).OR).toContainEqual({
      entityType: { in: ["client", "lead", "candidate", "project", "quote", "invoice", "file_share"] },
    });
  });

  it("condivisioni: nel filtro solo con 'read' sul modulo file_shares", async () => {
    expect((await visibilityOf(shareActor("none"))).OR).toContainEqual({
      entityType: { in: ["client", "lead", "project"] },
    });
  });

  it("note e task: solo gli id visibili all'attore entrano nel filtro", async () => {
    vi.mocked(attachmentRepo.listLinkedEntityIds).mockImplementation(async (t) =>
      t === "note" ? ["n1", "n2"] : ["t1", "t2"],
    );
    vi.mocked(noteRepo.visibleIds).mockResolvedValue(new Set(["n1"]));
    vi.mocked(taskRepo.boardTasksByIds).mockResolvedValue([
      { id: "t1", ownerId: null },
      { id: "t2", ownerId: "altro" },
    ] as unknown as Awaited<ReturnType<typeof taskRepo.boardTasksByIds>>);

    const where = await visibilityOf(memberWith("read"));
    expect(where.OR).toContainEqual({ entityType: "note", entityId: { in: ["n1"] } });
    expect(where.OR).toContainEqual({ entityType: "task", entityId: { in: ["t1"] } });
  });

  it("caricamenti diretti: radice più le sole cartelle raggiungibili", async () => {
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    expect((await visibilityOf(memberWith("read"))).OR).toContainEqual({
      entityType: null,
      OR: [{ folderId: null }, { folderId: { in: ["f1"] } }],
    });
  });
});

describe("getStorageUsage", () => {
  const sizes = {
    total: { bytes: 100, count: 3 },
    byEntityType: [
      { entityType: "client", bytes: 60, count: 2 },
      { entityType: null, bytes: 40, count: 1 },
    ],
    byClient: [{ clientId: "c1", bytes: 60, count: 2 }],
    quotePdf: { bytes: 10, count: 1 },
  };

  it("somma allegati e PDF preventivi; ogni categoria è presente, anche a zero", async () => {
    vi.mocked(attachmentRepo.sumSizes).mockResolvedValue(sizes);
    const usage = await getStorageUsage(owner);
    expect(usage.totalBytes).toBe(110);
    expect(usage.fileCount).toBe(4);
    expect(usage.byCategory.direct).toEqual({ bytes: 40, count: 1 });
    expect(usage.byCategory.client).toEqual({ bytes: 60, count: 2 });
    expect(usage.byCategory.invoice).toEqual({ bytes: 0, count: 0 });
    expect(usage.byClient).toEqual([{ clientId: "c1", bytes: 60, count: 2 }]);
    expect(usage.quotePdf).toEqual({ bytes: 10, count: 1 });
  });

  it.each([
    ["senza limite", null, null],
    ["con limite", 1024, 1024],
  ])("quota %s dai limiti dell'azienda → quotaBytes", async (_caso, limite, atteso) => {
    vi.mocked(getEntitlements).mockResolvedValue({ limits: { storageBytes: limite } } as never);
    vi.mocked(attachmentRepo.sumSizes).mockResolvedValue(sizes);
    expect((await getStorageUsage(owner)).quotaBytes).toBe(atteso);
  });

  it("senza 'read' sul modulo: PermissionDenied", async () => {
    await expect(getStorageUsage(memberWith("none"))).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(attachmentRepo.sumSizes).not.toHaveBeenCalled();
  });
});

describe("getStorageTotal", () => {
  it("restituisce il totale e il limite dell'azienda letto dall'abbonamento", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ limits: { storageBytes: 10_000 } } as never);
    expect(await getStorageTotal(owner)).toEqual({ totalBytes: 110, quotaBytes: 10_000 });
  });

  it("senza limite la quota e' null", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ limits: { storageBytes: null } } as never);
    expect((await getStorageTotal(owner)).quotaBytes).toBeNull();
  });

  it("senza 'read' sul modulo: PermissionDenied", async () => {
    await expect(getStorageTotal(memberWith("none"))).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(attachmentRepo.sumTotalBytes).not.toHaveBeenCalled();
  });
});

describe("moveFileToFolder", () => {
  it("sposta un file diretto in una cartella raggiungibile", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord());
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    vi.mocked(attachmentRepo.moveToFolder).mockResolvedValue(directRecord({ folderId: "f1" }));
    await moveFileToFolder(owner, { id: "a1", folderId: "f1" });
    expect(attachmentRepo.moveToFolder).toHaveBeenCalledWith("a1", "f1");
  });

  it("file legato a un'entità: ValidationError, resta dov'è", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(record());
    await expect(
      moveFileToFolder(owner, { id: "a1", folderId: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(attachmentRepo.moveToFolder).not.toHaveBeenCalled();
  });

  it("cartella di destinazione non raggiungibile: NotFound", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord());
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    await expect(
      moveFileToFolder(owner, { id: "a1", folderId: "privata" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(attachmentRepo.moveToFolder).not.toHaveBeenCalled();
  });

  it("file caricato da altri, senza 'manage': PermissionDenied", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord({ uploadedById: "altro" }));
    await expect(
      moveFileToFolder(memberWith("write"), { id: "a1", folderId: null }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(attachmentRepo.moveToFolder).not.toHaveBeenCalled();
  });
});

describe("renameFile", () => {
  it("chi ha caricato il file lo rinomina (la chiave storage resta)", async () => {
    const mio = directRecord({ uploadedById: "m1" });
    vi.mocked(attachmentRepo.findById).mockResolvedValue(mio);
    vi.mocked(attachmentRepo.rename).mockResolvedValue({ ...mio, fileName: "nuovo.pdf" });
    await renameFile(memberWith("write"), { id: "a1", fileName: "nuovo.pdf" });
    expect(attachmentRepo.rename).toHaveBeenCalledWith("a1", "nuovo.pdf");
  });

  it("file caricato da altri, senza 'manage': PermissionDenied", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord({ uploadedById: "altro" }));
    await expect(
      renameFile(memberWith("write"), { id: "a1", fileName: "nuovo.pdf" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(attachmentRepo.rename).not.toHaveBeenCalled();
  });

  it("file legato a un'entità: passa dall'autorizzazione dell'entità", async () => {
    // Stesso file caricato dall'attore, ma senza accesso al cliente collegato:
    // non basta essere l'uploader, l'entità decide come per download e delete.
    const senzaClienti: AuthUser = {
      ...memberWith("write"),
      moduleAccess: { attachments: "write", clients: "none" },
    };
    vi.mocked(attachmentRepo.findById).mockResolvedValue(record({ uploadedById: "m1" }));
    await expect(
      renameFile(senzaClienti, { id: "a1", fileName: "nuovo.pdf" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(attachmentRepo.rename).not.toHaveBeenCalled();
  });
});

describe("caricamenti diretti: download e delete", () => {
  it("basta 'read' per scaricare un file in radice", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord());
    const { record: r } = await getAttachmentForDownload(memberWith("read"), "a1");
    expect(r.id).toBe("a1");
    expect(fakeProvider.get).toHaveBeenCalledWith("files/abc.pdf");
  });

  it("file in una cartella non raggiungibile: NotFound, niente storage", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord({ folderId: "privata" }));
    vi.mocked(listFileFolders).mockResolvedValue([folder("f1")]);
    await expect(
      getAttachmentForDownload(memberWith("read"), "a1"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("chi l'ha caricato lo elimina (storage + soft delete)", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord({ uploadedById: "m1" }));
    vi.mocked(attachmentRepo.softDelete).mockResolvedValue(directRecord({ deletedAt: new Date() }));
    await deleteAttachment(memberWith("write"), "a1");
    expect(fakeProvider.delete).toHaveBeenCalledWith("files/abc.pdf");
    expect(attachmentRepo.softDelete).toHaveBeenCalledWith("a1");
  });

  it("file caricato da altri, senza 'manage': PermissionDenied", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord({ uploadedById: "altro" }));
    await expect(deleteAttachment(memberWith("write"), "a1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(fakeProvider.delete).not.toHaveBeenCalled();
    expect(attachmentRepo.softDelete).not.toHaveBeenCalled();
  });
});

describe("getAttachmentRecord", () => {
  it("ritorna il record senza leggere lo storage", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(directRecord());
    const r = await getAttachmentRecord(memberWith("read"), "a1");
    expect(r.id).toBe("a1");
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });

  it("stesso gate di download: task privato altrui → NotFound, niente storage", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      record({ entityType: "task", entityId: "t1" }),
    );
    vi.mocked(taskRepo.findById).mockResolvedValue(taskWith("o2"));
    await expect(getAttachmentRecord(member, "a1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fakeProvider.get).not.toHaveBeenCalled();
  });
});

describe("schema della vista documentale", () => {
  it("i gruppi MIME partizionano la whitelist dei tipi caricabili", () => {
    // Snapshot scritto a mano (niente derivazione dalla costante sotto test):
    // se si aggiunge un MIME consentito, il gruppo dev'essere una scelta esplicita.
    expect(MIME_GROUPS).toEqual({
      images: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"],
      documents: [
        "application/pdf",
        "text/plain",
        "text/csv",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ],
      archives: ["application/zip"],
    });
    // Partizione completa: nessun tipo caricabile resta fuori dal filtro.
    expect(new Set(Object.values(MIME_GROUPS).flat())).toEqual(ALLOWED_MIME_TYPES);
  });

  it("query di lista: default e filtri vuoti equivalenti all'assenza di filtro", () => {
    expect(listFilesQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 20,
      sort: "createdAt",
      dir: "desc",
    });
    const vuoti = listFilesQuerySchema.parse({ entityType: "", mimeGroup: "", q: "" });
    expect(vuoti.entityType).toBeUndefined();
    expect(vuoti.mimeGroup).toBeUndefined();
    expect(vuoti.q).toBeUndefined();
  });

  it("'direct' è un valore ammesso di entityType, gli sconosciuti no", () => {
    expect(listFilesQuerySchema.parse({ entityType: "direct" }).entityType).toBe("direct");
    expect(() => listFilesQuerySchema.parse({ entityType: "sconosciuto" })).toThrow();
  });

  it("'file_share' è un tipo del registro: filtrabile dalla vista documentale", () => {
    // Valore scritto a mano: il registro degli entityType si estende di
    // proposito, non per effetto collaterale di un'altra modifica.
    expect(listFilesQuerySchema.parse({ entityType: "file_share" }).entityType).toBe(
      "file_share",
    );
  });

  it.each([
    ["upload", uploadDirectFileSchema, { folderId: "" }],
    ["spostamento", moveFileSchema, { id: "a1", folderId: "" }],
  ])("%s: cartella vuota significa radice (null), non 'non specificata'", (_caso, schema, input) => {
    expect(schema.parse(input).folderId).toBeNull();
    expect(uploadDirectFileSchema.parse({}).folderId).toBeNull();
  });
});
