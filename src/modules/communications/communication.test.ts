import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./communication.repository");
vi.mock("@/modules/timeline/timeline.service", () => ({
  recordTimelineEvent: vi.fn(),
}));

import * as repo from "./communication.repository";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import {
  createCommunication,
  deleteCommunication,
  getCommunication,
  listClientsToRecontact,
  searchCommunications,
  updateCommunication,
} from "./communication.service";
import type { CommunicationData } from "./communication.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
const inactive: AuthUser = { id: "x1", role: Role.member, isActive: false };

function comm(over: Partial<CommunicationData> = {}): CommunicationData {
  return {
    id: "k1",
    clientId: "c1",
    leadId: null,
    contactId: null,
    kind: "email",
    direction: "inbound",
    subject: "Preventivo",
    body: "Buongiorno, vorrei un preventivo.",
    occurredAt: new Date("2026-06-01T10:00:00Z"),
    fromAddress: "cliente@acme.it",
    toAddresses: "noi@qursor.it",
    durationMinutes: null,
    createdById: "m1",
    createdByName: "Mario",
    createdAt: new Date(),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(repo.activeAddressesOf).mockResolvedValue([]);
});

describe("createCommunication", () => {
  it("utente non attivo è rifiutato", async () => {
    await expect(
      createCommunication(inactive, {
        clientId: "c1",
        kind: "email",
        body: "x",
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("crea e registra evento timeline communication_logged", async () => {
    vi.mocked(repo.create).mockResolvedValue(comm());
    await createCommunication(member, {
      clientId: "c1",
      kind: "email",
      direction: "inbound",
      body: "Buongiorno",
    });
    expect(recordTimelineEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "communication_logged",
        clientId: "c1",
        entityType: "Communication",
      }),
    );
  });

  it("default occurredAt quando non fornito", async () => {
    vi.mocked(repo.create).mockResolvedValue(comm());
    await createCommunication(member, {
      clientId: "c1",
      kind: "call",
      body: "Sintesi chiamata",
    });
    const arg = vi.mocked(repo.create).mock.calls[0][0];
    expect(arg.occurredAt).toBeInstanceOf(Date);
  });

  it("outreach su un lead (leadId, senza clientId) non registra evento timeline", async () => {
    vi.mocked(repo.create).mockResolvedValue(
      comm({ clientId: null, leadId: "l1" }),
    );
    await createCommunication(member, {
      leadId: "l1",
      kind: "call",
      body: "Chiamato, non interessato per ora",
    });
    expect(recordTimelineEvent).not.toHaveBeenCalled();
  });

  // Unico test di validazione Zod rimasto nel file: a differenza di "body
  // vuoto"/"query troppo corta"/"days negativo" (vincoli dichiarativi di
  // libreria, rimossi), lo XOR clientId/leadId è una regola di dominio
  // implementata con un .refine() custom nello schema.
  it("serve esattamente uno tra clientId e leadId", async () => {
    await expect(
      createCommunication(member, { kind: "call", body: "x" }),
    ).rejects.toThrow();
    await expect(
      createCommunication(member, {
        clientId: "c1",
        leadId: "l1",
        kind: "call",
        body: "x",
      }),
    ).rejects.toThrow();
  });

  it("externalId già presente non duplica (idempotente)", async () => {
    vi.mocked(repo.findByExternalId).mockResolvedValue({ id: "k1" });
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "m1",
    });
    vi.mocked(repo.listForClient).mockResolvedValue([comm({ id: "k1" })]);
    const result = await createCommunication(member, {
      clientId: "c1",
      kind: "email",
      body: "Buongiorno",
      externalId: "msg-123",
    });
    expect(result.id).toBe("k1");
    expect(repo.create).not.toHaveBeenCalled();
  });
});

describe("searchCommunications", () => {
  it("inoltra q e clientId al repository", async () => {
    vi.mocked(repo.search).mockResolvedValue([comm()]);
    const res = await searchCommunications(member, {
      q: "preventivo",
      clientId: "c1",
    });
    expect(repo.search).toHaveBeenCalledWith("preventivo", "c1", 20, []);
    expect(res).toHaveLength(1);
  });
});

describe("visibilita' delle email non abbinate", () => {
  it("getCommunication passa le caselle attive dell'attore al repository", async () => {
    vi.mocked(repo.activeAddressesOf).mockResolvedValue(["m1@qursor.it"]);
    vi.mocked(repo.findByIdFull).mockResolvedValue(comm());
    await getCommunication(member, "k1");
    expect(repo.activeAddressesOf).toHaveBeenCalledWith("m1", undefined);
    expect(repo.findByIdFull).toHaveBeenCalledWith("k1", ["m1@qursor.it"]);
  });

  it("email non visibile (anche per l'owner) -> NotFoundError, non 403", async () => {
    vi.mocked(repo.findByIdFull).mockResolvedValue(null);
    await expect(getCommunication(owner, "k9")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("l'account macchina non ha caselle: il repository riceve il flag", async () => {
    const bot: AuthUser = { id: "s1", role: Role.member, isActive: true, isServiceAccount: true };
    vi.mocked(repo.findByIdFull).mockResolvedValue(null);
    await expect(getCommunication(bot, "k1")).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.activeAddressesOf).toHaveBeenCalledWith("s1", true);
  });

  it("la ricerca passa le caselle attive", async () => {
    vi.mocked(repo.activeAddressesOf).mockResolvedValue(["m1@qursor.it"]);
    vi.mocked(repo.search).mockResolvedValue([]);
    await searchCommunications(owner, { q: "preventivo" });
    expect(vi.mocked(repo.search).mock.calls[0][3]).toEqual(["m1@qursor.it"]);
  });

  it("modifica e cancellazione di un'email non visibile -> NotFoundError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(updateCommunication(owner, "k9", { subject: "x" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteCommunication(owner, "k9")).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.findById).toHaveBeenCalledWith("k9", []);
  });
});

describe("getCommunication", () => {
  it("comunicazione inesistente -> NotFoundError", async () => {
    vi.mocked(repo.findByIdFull).mockResolvedValue(null);
    await expect(getCommunication(owner, "nope")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("updateCommunication", () => {
  it("comunicazione inesistente -> NotFoundError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(
      updateCommunication(owner, "nope", { subject: "x" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("l'autore può modificare la propria", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "m1",
    });
    vi.mocked(repo.update).mockResolvedValue(comm({ subject: "Nuovo oggetto" }));
    await updateCommunication(member, "k1", { subject: "Nuovo oggetto" });
    expect(repo.update).toHaveBeenCalledWith(
      "k1",
      expect.objectContaining({ subject: "Nuovo oggetto" }),
    );
  });

  it("un altro member non autore non può modificare", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "a1",
    });
    await expect(
      updateCommunication(member, "k1", { subject: "x" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("owner può modificare comunicazione altrui", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "a1",
    });
    vi.mocked(repo.update).mockResolvedValue(comm());
    await updateCommunication(owner, "k1", { subject: "x" });
    expect(repo.update).toHaveBeenCalled();
  });

  it("non inoltra 'body' al repository quando assente dall'input (colonna gestita dal sidecar collaborativo)", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "m1",
    });
    vi.mocked(repo.update).mockResolvedValue(comm());
    await updateCommunication(member, "k1", { subject: "x" });
    const arg = vi.mocked(repo.update).mock.calls[0][1];
    expect(arg.body).toBeUndefined();
  });

  it("inoltra 'body' al repository quando presente (fallback non-collaborativo, WS irraggiungibile)", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "m1",
    });
    vi.mocked(repo.update).mockResolvedValue(comm());
    await updateCommunication(member, "k1", {
      subject: "x",
      body: "Testo scritto dall'editor di fallback",
    });
    const arg = vi.mocked(repo.update).mock.calls[0][1];
    expect(arg.body).toBe("Testo scritto dall'editor di fallback");
  });
});

describe("deleteCommunication", () => {
  it("comunicazione inesistente -> NotFoundError", async () => {
    vi.mocked(repo.findById).mockResolvedValue(null);
    await expect(deleteCommunication(owner, "nope")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("l'autore può cancellare la propria", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "m1",
    });
    await deleteCommunication(member, "k1");
    expect(repo.softDelete).toHaveBeenCalledWith("k1");
  });

  it("un altro member non autore non può cancellare", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "a1",
    });
    await expect(
      deleteCommunication(member, "k1"),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("owner può cancellare comunicazione altrui", async () => {
    vi.mocked(repo.findById).mockResolvedValue({
      id: "k1",
      clientId: "c1",
      leadId: null,
      direction: "inbound",
      fromAddress: null,
      toAddresses: null,
      createdById: "a1",
    });
    await deleteCommunication(owner, "k1");
    expect(repo.softDelete).toHaveBeenCalledWith("k1");
  });
});

describe("listClientsToRecontact", () => {
  const ADESSO = new Date("2026-08-21T12:00:00.000Z");

  function riga(over: Partial<repo.ClientLastContactRow> = {}): repo.ClientLastContactRow {
    return { clientId: "c1", clientName: "ACME", lastContactAt: null, ...over };
  }

  /** Contatto avvenuto `giorni` giorni prima di ADESSO. */
  function giorniFa(giorni: number): Date {
    return new Date(ADESSO.getTime() - giorni * 24 * 60 * 60 * 1000);
  }

  it("utente non attivo è rifiutato", async () => {
    await expect(listClientsToRecontact(inactive, {}, ADESSO)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("serve la lettura clienti, non basta l'accesso alle comunicazioni", async () => {
    const senzaClienti: AuthUser = {
      ...member,
      moduleAccess: { clients: "none" },
    };
    await expect(
      listClientsToRecontact(senzaClienti, {}, ADESSO),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("serve l'accesso alle comunicazioni, non basta la lettura clienti", async () => {
    const senzaComunicazioni: AuthUser = {
      ...member,
      moduleAccess: { communications: "none" },
    };
    await expect(
      listClientsToRecontact(senzaComunicazioni, {}, ADESSO),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("filtra per giorni di silenzio e ordina dal contatto più vecchio", async () => {
    vi.mocked(repo.clientsWithLastContact).mockResolvedValue([
      riga({ clientId: "fresco", clientName: "Fresco", lastContactAt: giorniFa(5) }),
      riga({ clientId: "vecchio", clientName: "Vecchio", lastContactAt: giorniFa(90) }),
      riga({ clientId: "medio", clientName: "Medio", lastContactAt: giorniFa(45) }),
    ]);

    const out = await listClientsToRecontact(member, { days: 30 }, ADESSO);

    expect(out.map((r) => r.clientId)).toEqual(["vecchio", "medio"]);
    expect(out[0].daysSince).toBe(90);
  });

  it("il confine conta: esattamente N giorni di silenzio è già da ricontattare", async () => {
    vi.mocked(repo.clientsWithLastContact).mockResolvedValue([
      riga({ clientId: "al-limite", lastContactAt: giorniFa(30) }),
    ]);

    const out = await listClientsToRecontact(member, { days: 30 }, ADESSO);

    expect(out.map((r) => r.clientId)).toEqual(["al-limite"]);
  });

  it("i mai contattati passano sempre, ma in coda", async () => {
    vi.mocked(repo.clientsWithLastContact).mockResolvedValue([
      riga({ clientId: "mai", clientName: "Mai sentito", lastContactAt: null }),
      riga({ clientId: "vecchio", lastContactAt: giorniFa(60) }),
    ]);

    const out = await listClientsToRecontact(member, { days: 30 }, ADESSO);

    expect(out.map((r) => r.clientId)).toEqual(["vecchio", "mai"]);
    expect(out[1].lastContactAt).toBeNull();
    expect(out[1].daysSince).toBeNull();
  });

  it("rispetta il limite dopo l'ordinamento", async () => {
    vi.mocked(repo.clientsWithLastContact).mockResolvedValue([
      riga({ clientId: "a", lastContactAt: giorniFa(40) }),
      riga({ clientId: "b", lastContactAt: giorniFa(80) }),
      riga({ clientId: "c", lastContactAt: null }),
    ]);

    const out = await listClientsToRecontact(member, { days: 30, limit: 1 }, ADESSO);

    expect(out.map((r) => r.clientId)).toEqual(["b"]);
  });
});
