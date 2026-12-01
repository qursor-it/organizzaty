import { describe, it, expect, vi, beforeEach } from "vitest";
import { ClientStatus, LeadStatus, Role } from "@/generated/prisma/client";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./lead.repository");
vi.mock("@/modules/clients/client.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/modules/notifications/notification.service", () => ({ notifyUsers: vi.fn() }));
// $transaction esegue subito il callback passando il mock stesso come tx.
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as leadRepo from "./lead.repository";
import * as clientRepo from "@/modules/clients/client.repository";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import { notifyUsers } from "@/modules/notifications/notification.service";
import {
  addLeadContact,
  archiveLead,
  convertClientToLead,
  getLead,
  listLeadContacts,
  listLeads,
  changeLeadStatus,
  convertLead,
  createLead,
  createLeadFromForm,
  deleteLead,
  removeLeadContact,
  updateLead,
} from "./lead.service";
import type { LeadData } from "./lead.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function lead(over: Partial<LeadData> = {}): LeadData {
  return {
    id: "l1",
    name: "Mario",
    companyName: "ACME",
    email: "mario@acme.it",
    phone: null,
    source: null,
    status: LeadStatus.new,
    estimatedValue: null,
    currency: "EUR",
    notes: null,
    convertedClientId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createLeadFromForm", () => {
  it("mappa il form su lead + contatto primario, i campi extra nelle note", async () => {
    vi.mocked(leadRepo.create).mockResolvedValue(lead());
    vi.mocked(clientRepo.addContact).mockResolvedValue({ id: "ct1" } as never);
    const res = await createLeadFromForm(owner, {
      name: "Anna Bianchi",
      email: "anna@example.com",
      message: "Vorrei un sito",
      fields: { budget: "5-10k", privacy: true },
    });
    expect(res).toEqual({ id: "l1" });
    expect(leadRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Anna Bianchi",
        companyName: "Anna Bianchi",
        source: "Form sito web",
        notes: "Vorrei un sito\n\nbudget: 5-10k\nprivacy: true",
      }),
      "o1",
    );
    expect(clientRepo.addContact).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: "Anna Bianchi", email: "anna@example.com", isPrimary: true, leadId: "l1" }),
    );    expect(notifyUsers).toHaveBeenCalledWith(
      expect.objectContaining({ type: "lead_form_received", leadId: "l1", leadName: "Anna Bianchi", source: "Form sito web" }),
    );
  });

  it("tronca alle 2000 battute delle note un messaggio lungo invece di rifiutarlo", async () => {
    vi.mocked(leadRepo.create).mockResolvedValue(lead());
    await createLeadFromForm(owner, { name: "Anna", email: "a@b.it", message: "x".repeat(5000) });
    expect(vi.mocked(leadRepo.create).mock.calls[0]![0].notes).toHaveLength(2000);
  });

  it("rifiuta un invio senza email né telefono", async () => {
    await expect(createLeadFromForm(owner, { name: "Anna" })).rejects.toThrow(/email o telefono/);
  });

  it("member non può creare", async () => {
    await expect(createLeadFromForm(member, { name: "A", email: "a@b.it" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("createLead", () => {
  it("member non può creare", async () => {
    await expect(createLead(member, { name: "X" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("owner crea", async () => {
    vi.mocked(leadRepo.create).mockResolvedValue(lead());
    const created = await createLead(owner, { name: "Mario", companyName: "ACME" });
    expect(created.id).toBe("l1");
  });

  it("senza nome referente usa l'azienda come name", async () => {
    vi.mocked(leadRepo.create).mockResolvedValue(lead());
    await createLead(owner, { companyName: "ACME" });
    expect(leadRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "ACME" }),
      "o1",
    );
  });

  it("crea i contatti opzionali passati insieme al lead", async () => {
    vi.mocked(leadRepo.create).mockResolvedValue(lead());
    vi.mocked(clientRepo.addContact).mockResolvedValue({ id: "ct1" } as never);
    await createLead(owner, {
      companyName: "ACME",
      contacts: [{ firstName: "Anna", isPrimary: true }],
    });
    expect(clientRepo.unsetPrimaryContacts).toHaveBeenCalledWith({ leadId: "l1" });
    expect(clientRepo.addContact).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: "Anna", leadId: "l1" }),
    );
  });
});

describe("updateLead", () => {
  it("lead inesistente → NotFound", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(null);
    await expect(updateLead(owner, "x", { status: "contacted" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("inoltra expectedUpdatedAt al repository (concorrenza ottimistica)", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(leadRepo.update).mockResolvedValue(lead({ notes: "aggiornato" }));
    const token = new Date("2026-01-01T10:00:00.000Z");

    await updateLead(owner, "l1", { notes: "aggiornato", expectedUpdatedAt: token.toISOString() });

    expect(leadRepo.update).toHaveBeenCalledWith(
      "l1",
      expect.objectContaining({ notes: "aggiornato" }),
      owner.id,
      token,
    );
  });

  it("token di concorrenza ormai vecchio (repo in Conflict) → ConflictError", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(leadRepo.update).mockRejectedValueOnce(
      new ConflictError("Lead modificato da un altro utente: ricarica la pagina"),
    );

    await expect(
      updateLead(owner, "l1", { notes: "x", expectedUpdatedAt: new Date().toISOString() }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("archiveLead", () => {
  it("imposta solo status=archived, nessun soft delete", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(leadRepo.update).mockResolvedValue(
      lead({ status: LeadStatus.archived }),
    );
    const archived = await archiveLead(owner, "l1");
    expect(archived.deletedAt).toBeNull();
    expect(archived.status).toBe(LeadStatus.archived);
    expect(leadRepo.update).toHaveBeenCalledWith(
      "l1",
      { status: LeadStatus.archived },
      "o1",
    );
  });
});

describe("deleteLead", () => {
  it("member non puo cancellare", async () => {
    await expect(deleteLead(member, "l1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("soft delete e audit", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(leadRepo.softDelete).mockResolvedValue(
      lead({ deletedAt: new Date("2026-07-08T10:00:00.000Z") }),
    );

    const deleted = await deleteLead(owner, "l1");

    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(leadRepo.softDelete).toHaveBeenCalledWith("l1", "o1");
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "lead.deleted" }),
    );
  });
});

describe("changeLeadStatus", () => {
  it("member non può cambiare stato", async () => {
    await expect(
      changeLeadStatus(member, "l1", { status: "contacted" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner cambia stato", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(leadRepo.update).mockResolvedValue(
      lead({ status: LeadStatus.contacted }),
    );
    const updated = await changeLeadStatus(owner, "l1", { status: "contacted" });
    expect(updated.status).toBe(LeadStatus.contacted);
  });
});

describe("convertLead", () => {
  it("crea il cliente, collega e scrive audit lead.converted (in transazione)", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(clientRepo.create).mockResolvedValue({ id: "c1", name: "ACME" } as never);
    vi.mocked(leadRepo.markConverted).mockResolvedValue(true);

    const { client, lead: updated } = await convertLead(owner, "l1");
    expect(client.id).toBe("c1");
    expect(updated.convertedClientId).toBe("c1");
    expect(leadRepo.markConverted).toHaveBeenCalledWith(
      "l1",
      "c1",
      "o1",
      expect.anything(),
    );
    expect(clientRepo.reassignContactsToClient).toHaveBeenCalledWith(
      "l1",
      "c1",
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "client.created" }),
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead.converted",
        // Il nome del lead accompagna la conversione: senza, la entry dice
        // solo che un id è diventato un altro id.
        after: expect.objectContaining({ name: expect.any(String) }),
      }),
      expect.anything(),
    );
  });

  it("lead già convertito → Conflict", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(
      lead({ convertedClientId: "c0" }),
    );
    await expect(convertLead(owner, "l1")).rejects.toBeInstanceOf(ConflictError);
    expect(clientRepo.create).not.toHaveBeenCalled();
  });

  it("conversione concorrente (markConverted torna false) → Conflict, niente client orfano", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(lead());
    vi.mocked(clientRepo.create).mockResolvedValue({ id: "c1", name: "ACME" } as never);
    vi.mocked(leadRepo.markConverted).mockResolvedValue(false);

    await expect(convertLead(owner, "l1")).rejects.toBeInstanceOf(ConflictError);
    expect(clientRepo.reassignContactsToClient).not.toHaveBeenCalled();
  });
});

describe("contatti lead", () => {
  it("member non può aggiungere contatti al lead", async () => {
    await expect(
      addLeadContact(member, "l1", { firstName: "Anna" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner aggiunge un contatto, legato al leadId", async () => {
    vi.mocked(clientRepo.addContact).mockResolvedValue({ id: "ct1" } as never);
    await addLeadContact(owner, "l1", { firstName: "Anna", isPrimary: true });
    expect(clientRepo.unsetPrimaryContacts).toHaveBeenCalledWith({ leadId: "l1" });
    expect(clientRepo.addContact).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: "l1", firstName: "Anna" }),
    );
  });

  it("member non può rimuovere un contatto del lead", async () => {
    await expect(removeLeadContact(member, "ct1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("listLeads / getLead / listLeadContacts", () => {
  it("chi non ha lettura sui lead è respinto prima della query", async () => {
    const senzaAccesso: AuthUser = {
      id: "m9", role: Role.member, isActive: true, moduleAccess: { leads: "none" },
    };
    await expect(listLeads(senzaAccesso, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getLead(senzaAccesso, "l1")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(listLeadContacts(senzaAccesso, "l1")).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(leadRepo.list).not.toHaveBeenCalled();
  });

  it("member legge i lead (default 'read' sul modulo)", async () => {
    vi.mocked(leadRepo.list).mockResolvedValue({ items: [lead()], total: 1, page: 1, pageSize: 20 });
    await expect(listLeads(member, {})).resolves.toMatchObject({ total: 1 });
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(leadRepo.list).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await listLeads(member, undefined);
    expect(leadRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("lead inesistente → NotFound", async () => {
    vi.mocked(leadRepo.findById).mockResolvedValue(null);
    await expect(getLead(member, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("i contatti sono chiesti per il lead indicato", async () => {
    vi.mocked(clientRepo.listContactsForLead).mockResolvedValue([]);
    await listLeadContacts(member, "l1");
    expect(clientRepo.listContactsForLead).toHaveBeenCalledWith("l1");
  });
});

describe("convertClientToLead", () => {
  it("member non può riconvertire un cliente in lead", async () => {
    await expect(convertClientToLead(member, "c1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(clientRepo.findById).not.toHaveBeenCalled();
  });

  it("cliente inesistente → NotFound, nessun lead creato", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue(null);
    await expect(convertClientToLead(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(leadRepo.create).not.toHaveBeenCalled();
  });

  it("riporta i dati del cliente sul lead e archivia il cliente nella stessa transazione", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1",
      name: "ACME",
      status: ClientStatus.active,
      primaryEmail: "info@acme.it",
      phone: "0123",
      notes: "cliente storico",
    } as never);
    vi.mocked(leadRepo.create).mockResolvedValue(lead({ id: "l9", companyName: "ACME" }));

    const created = await convertClientToLead(owner, "c1");

    expect(created.id).toBe("l9");
    expect(leadRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "ACME",
        companyName: "ACME",
        email: "info@acme.it",
        phone: "0123",
        status: "new",
      }),
      owner.id,
      expect.anything(),
    );
    // Il cliente non resta attivo in parallelo al lead appena creato.
    expect(clientRepo.update).toHaveBeenCalledWith(
      "c1",
      { status: ClientStatus.archived },
      owner.id,
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "client.updated",
        after: expect.objectContaining({ convertedToLeadId: "l9" }),
      }),
      expect.anything(),
    );
  });

  it("i campi opzionali assenti sul cliente non diventano stringhe vuote sul lead", async () => {
    vi.mocked(clientRepo.findById).mockResolvedValue({
      id: "c1", name: "ACME", status: ClientStatus.active,
      primaryEmail: null, phone: null, notes: null,
    } as never);
    vi.mocked(leadRepo.create).mockResolvedValue(lead({ id: "l9" }));
    await convertClientToLead(owner, "c1");
    const arg = vi.mocked(leadRepo.create).mock.calls.at(-1)![0];
    expect(arg.email).toBeUndefined();
    expect(arg.phone).toBeUndefined();
  });
});
