import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ClientStatus,
  ClientType,
  Role,
} from "@/generated/prisma/client";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./client.repository");
vi.mock("@/modules/attachments/attachment.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock. Finto solo lo scrittore.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));

import * as clientRepo from "./client.repository";
import * as attachmentRepo from "@/modules/attachments/attachment.repository";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import {
  addContact,
  getClient,
  getClientLogo,
  listClientOptions,
  listClientRevenues,
  removeContact,
  setClientLogo,
  updateContact,
  archiveClient,
  changeClientStatus,
  createClient,
  deleteClient,
  listClients,
  updateClient,
} from "./client.service";
import { MAX_CLIENT_LOGO_BYTES } from "./client.schema";
import type { AttachmentRecord } from "@/modules/attachments/attachment.types";
import type { ClientRecord, ClientWithContacts } from "./client.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function client(over: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: "c1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    name: "ACME",
    type: ClientType.company,
    status: ClientStatus.active,
    primaryEmail: null,
    phone: null,
    website: null,
    vatNumber: null,
    taxCode: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    postalCode: null,
    province: null,
    country: "IT",
    notes: null,
    logoAttachmentId: null,
    createdById: "o1",
    updatedById: "o1",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    deletedAt: null,
    ...over,
  };
}

function attachment(over: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return {
    id: "att1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    entityType: "client",
    entityId: "c1",
    fileName: "logo.png",
    storageBackend: "s3",
    storageKey: "client/c1/logo.png",
    fileSize: 2048,
    mimeType: "image/png",
    uploadedById: "o1",
    folderId: null,
    clientId: "c1",
    createdAt: new Date("2026-01-01"),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createClient", () => {
  it("member non può creare", async () => {
    await expect(createClient(member, { name: "X" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("owner crea e scrive audit", async () => {
    vi.mocked(clientRepo.create).mockResolvedValue(client());
    const created = await createClient(owner, { name: "ACME" });
    expect(created.id).toBe("c1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.created", entityType: "Client" }),
    );
  });

  it("rifiuta nome mancante", async () => {
    await expect(createClient(owner, { name: "" })).rejects.toThrow();
  });
});

describe("updateClient", () => {
  it("cliente inesistente → NotFound", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    await expect(
      updateClient(owner, "x", { name: "Y" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("aggiorna e scrive audit", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(client({ name: "ACME 2" }));
    const updated = await updateClient(owner, "c1", { name: "ACME 2" });
    expect(updated.name).toBe("ACME 2");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.updated" }),
    );
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "client_updated" }),
    );
  });

  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(client({ name: "ACME 2" }));
    const token = new Date("2026-01-01T10:00:00.000Z");

    await updateClient(owner, "c1", { name: "ACME 2", expectedUpdatedAt: token.toISOString() });

    expect(clientRepo.update).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ name: "ACME 2" }),
      owner.id,
      undefined,
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockRejectedValueOnce(
      new ConflictError("Cliente modificato da un altro utente: ricarica la pagina"),
    );

    await expect(
      updateClient(owner, "c1", { name: "ACME 2", expectedUpdatedAt: new Date().toISOString() }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("cambio di stato genera un evento timeline distinto client_status_changed", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client({ status: ClientStatus.active }) as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(
      client({ status: ClientStatus.suspended }),
    );
    await updateClient(owner, "c1", { status: ClientStatus.suspended });
    expect(recordTimelineEvent).toHaveBeenCalledTimes(1);
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "client_status_changed",
        title: expect.stringContaining("Attivo"),
      }),
    );
  });
});

describe("archiveClient", () => {
  it("imposta solo status=archived, nessun soft delete", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(
      client({ status: ClientStatus.archived }),
    );
    const archived = await archiveClient(owner, "c1");
    expect(archived.deletedAt).toBeNull();
    expect(archived.status).toBe(ClientStatus.archived);
    expect(clientRepo.update).toHaveBeenCalledWith(
      "c1",
      { status: ClientStatus.archived },
      "o1",
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.archived" }),
    );
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "client_status_changed" }),
    );
  });

  it("cliente già archiviato resta raggiungibile (findById non filtra per status)", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client({ status: ClientStatus.archived }) as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(
      client({ status: ClientStatus.archived }),
    );
    await archiveClient(owner, "c1");
    // Nessun cambio di stato reale: non deve generare un evento timeline.
    expect(recordTimelineEvent).not.toHaveBeenCalled();
  });
});

describe("deleteClient", () => {
  it("member non puo cancellare", async () => {
    await expect(deleteClient(member, "c1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("soft delete e audit", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.softDelete).mockResolvedValue(
      client({ deletedAt: new Date("2026-07-08T10:00:00.000Z") }),
    );

    const deleted = await deleteClient(owner, "c1");

    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(clientRepo.softDelete).toHaveBeenCalledWith("c1", "o1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.deleted" }),
    );
  });
});

describe("changeClientStatus", () => {
  it("member non può cambiare stato", async () => {
    await expect(
      changeClientStatus(member, "c1", { status: "suspended" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner cambia stato e genera evento timeline", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client({ status: ClientStatus.active }) as ClientWithContacts,
    );
    vi.mocked(clientRepo.update).mockResolvedValue(
      client({ status: ClientStatus.suspended }),
    );
    const updated = await changeClientStatus(owner, "c1", { status: "suspended" });
    expect(updated.status).toBe(ClientStatus.suspended);
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "client_status_changed" }),
    );
  });
});

describe("listClients", () => {
  it("member può leggere", async () => {
    vi.mocked(clientRepo.list).mockResolvedValue({
      items: [client()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const res = await listClients(member, {});
    expect(res.total).toBe(1);
  });
});

describe("addContact", () => {
  it("primario azzera gli altri primari", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(clientRepo.addContact).mockResolvedValue({
      id: "ct1",
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: "c1",
      leadId: null,
      firstName: "Mario",
      lastName: null,
      role: null,
      email: null,
      phone: null,
      isPrimary: true,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });
    await addContact(owner, {
      clientId: "c1",
      firstName: "Mario",
      isPrimary: true,
    });
    expect(clientRepo.unsetPrimaryContacts).toHaveBeenCalledWith({ clientId: "c1" });
  });

  it("cliente inesistente → NotFound", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(false);
    await expect(
      addContact(owner, { clientId: "x", firstName: "Mario" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  // z.coerce.boolean() tratterebbe la stringa "false" (come inviata dal
  // form quando la checkbox è deselezionata) come true: regressione.
  it("isPrimary: stringa 'false' dal form resta false", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(clientRepo.addContact).mockResolvedValue({
      id: "ct1",
      organizationId: DEFAULT_ORGANIZATION_ID,
      clientId: "c1",
      leadId: null,
      firstName: "Mario",
      lastName: null,
      role: null,
      email: null,
      phone: null,
      isPrimary: false,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });
    await addContact(owner, {
      clientId: "c1",
      firstName: "Mario",
      isPrimary: "false",
    });
    expect(clientRepo.unsetPrimaryContacts).not.toHaveBeenCalled();
  });
});

describe("listClientOptions / getClient", () => {
  it("chi non ha lettura sui clienti è respinto prima della query", async () => {
    const senzaAccesso: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { clients: "none" },
    };
    await expect(listClientOptions(senzaAccesso)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getClient(senzaAccesso, "c1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(clientRepo.listOptions).not.toHaveBeenCalled();
  });

  it("member ottiene le opzioni per le dropdown (default 'read')", async () => {
    vi.mocked(clientRepo.listOptions).mockResolvedValue([{ id: "c1", name: "ACME" }]);
    await expect(listClientOptions(member)).resolves.toEqual([{ id: "c1", name: "ACME" }]);
  });

  it("cliente inesistente → NotFound", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    await expect(getClient(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner ottiene il cliente con i contatti", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      ...client(),
      contacts: [],
    } as ClientWithContacts);
    await expect(getClient(owner, "c1")).resolves.toMatchObject({ id: "c1" });
  });
});

describe("listClientRevenues", () => {
  it("dato economico: il member non lo vede", async () => {
    await expect(listClientRevenues(member, ["c1"])).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(clientRepo.listReceivedByClient).not.toHaveBeenCalled();
  });

  it("owner ottiene l'incassato per cliente", async () => {
    vi.mocked(clientRepo.listReceivedByClient).mockResolvedValue({ c1: 1200 });
    await expect(listClientRevenues(owner, ["c1"])).resolves.toEqual({ c1: 1200 });
  });

  it("elenco vuoto: nessun errore, delega comunque al repository", async () => {
    vi.mocked(clientRepo.listReceivedByClient).mockResolvedValue({});
    await expect(listClientRevenues(owner, [])).resolves.toEqual({});
  });
});

describe("updateContact / removeContact", () => {
  it("member non può modificare né rimuovere contatti", async () => {
    await expect(
      updateContact(member, "ct1", "c1", { firstName: "Anna" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(removeContact(member, "ct1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(clientRepo.updateContact).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.mocked(clientRepo.findContact).mockResolvedValue({ id: "ct1", clientId: "c1" } as never);
  });

  it("contatto inesistente o di un altro cliente: NotFound, niente scritture", async () => {
    await expect(
      updateContact(owner, "ct1", "altro", { isPrimary: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    vi.mocked(clientRepo.findContact).mockResolvedValue(null);
    await expect(removeContact(owner, "ct1")).rejects.toBeInstanceOf(NotFoundError);
    expect(clientRepo.unsetPrimaryContacts).not.toHaveBeenCalled();
    expect(clientRepo.updateContact).not.toHaveBeenCalled();
    expect(clientRepo.softDeleteContact).not.toHaveBeenCalled();
  });

  it("promuovere un contatto a primario azzera gli altri primari del cliente", async () => {
    vi.mocked(clientRepo.updateContact).mockResolvedValue({ id: "ct1" } as never);
    await updateContact(owner, "ct1", "c1", { firstName: "Anna", isPrimary: true });
    expect(clientRepo.unsetPrimaryContacts).toHaveBeenCalledWith({ clientId: "c1" });
  });

  it("modificare un contatto NON primario non tocca gli altri", async () => {
    vi.mocked(clientRepo.updateContact).mockResolvedValue({ id: "ct1" } as never);
    await updateContact(owner, "ct1", "c1", { firstName: "Anna", isPrimary: false });
    expect(clientRepo.unsetPrimaryContacts).not.toHaveBeenCalled();
  });

  it("la rimozione è un soft delete del contatto", async () => {
    vi.mocked(clientRepo.softDeleteContact).mockResolvedValue({ id: "ct1" } as never);
    await removeContact(owner, "ct1");
    expect(clientRepo.softDeleteContact).toHaveBeenCalledWith("ct1");
  });
});

describe("setClientLogo", () => {
  beforeEach(() => {
    vi.mocked(clientRepo.findById).mockResolvedValue(
      client() as ClientWithContacts,
    );
    vi.mocked(clientRepo.setLogoAttachment).mockResolvedValue(
      client({ logoAttachmentId: "att1" }),
    );
  });

  it("member non può impostare il logo (stesso livello della modifica cliente)", async () => {
    await expect(setClientLogo(member, "c1", "att1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(clientRepo.setLogoAttachment).not.toHaveBeenCalled();
  });

  it("owner imposta il logo e scrive audit", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(attachment());

    const updated = await setClientLogo(owner, "c1", "att1");

    expect(updated.logoAttachmentId).toBe("att1");
    expect(clientRepo.setLogoAttachment).toHaveBeenCalledWith("c1", "att1", "o1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.updated", entityType: "Client" }),
    );
  });

  // Formati caricabili come allegato ma non come logo.
  it.each([
    ["GIF", "image/gif"],
    ["PDF", "application/pdf"],
  ])("rifiuta un allegato in un formato non ammesso come logo: %s", async (_caso, mimeType) => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(attachment({ mimeType }));

    await expect(setClientLogo(owner, "c1", "att1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(clientRepo.setLogoAttachment).not.toHaveBeenCalled();
  });

  // Il logo finisce nel PDF come data-URI (base64, +4/3) e il sidecar rifiuta i
  // body oltre i 10MB: il tetto dedicato è ciò che impedisce alle versioni di
  // nascere senza stampa. Un solo test per la soglia, provata da entrambi i lati.
  it("il logo passa fino a MAX_CLIENT_LOGO_BYTES e viene rifiutato al byte dopo", async () => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      attachment({ fileSize: MAX_CLIENT_LOGO_BYTES }),
    );
    await expect(setClientLogo(owner, "c1", "att1")).resolves.toMatchObject({
      logoAttachmentId: "att1",
    });

    vi.mocked(attachmentRepo.findById).mockResolvedValue(
      attachment({ fileSize: MAX_CLIENT_LOGO_BYTES + 1 }),
    );
    await expect(setClientLogo(owner, "c1", "att1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(clientRepo.setLogoAttachment).toHaveBeenCalledTimes(1);
  });

  const allegatiNonSuoi: [string, AttachmentRecord | null][] = [
    ["un allegato di un altro cliente", attachment({ entityId: "c2" })],
    ["un caricamento diretto senza entità", attachment({ entityType: null, entityId: null })],
    ["un allegato inesistente o cestinato", null],
  ];
  it.each(allegatiNonSuoi)("non accetta %s", async (_caso, record) => {
    vi.mocked(attachmentRepo.findById).mockResolvedValue(record);

    await expect(setClientLogo(owner, "c1", "att1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(clientRepo.setLogoAttachment).not.toHaveBeenCalled();
  });

  it("null azzera il logo senza passare dagli allegati", async () => {
    vi.mocked(clientRepo.setLogoAttachment).mockResolvedValue(
      client({ logoAttachmentId: null }),
    );

    const updated = await setClientLogo(owner, "c1", null);

    expect(updated.logoAttachmentId).toBeNull();
    expect(attachmentRepo.findById).not.toHaveBeenCalled();
    expect(clientRepo.setLogoAttachment).toHaveBeenCalledWith("c1", null, "o1");
  });

  it("cliente inesistente → NotFound", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    await expect(setClientLogo(owner, "x", "att1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("getClientLogo", () => {
  it("risolve l'allegato nella route di anteprima autenticata", async () => {
    vi.mocked(clientRepo.findLogoAttachment).mockResolvedValue({
      id: "att1",
      mimeType: "image/png",
    });

    await expect(getClientLogo("c1")).resolves.toEqual({
      attachmentId: "att1",
      previewUrl: "/api/v1/attachments/att1/preview",
    });
  });

  it("nessun logo, o allegato cestinato → null", async () => {
    vi.mocked(clientRepo.findLogoAttachment).mockResolvedValue(null);
    await expect(getClientLogo("c1")).resolves.toBeNull();
  });
});
