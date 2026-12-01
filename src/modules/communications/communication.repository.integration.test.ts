import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import * as repo from "./communication.repository";
import { createTestOrganization, deleteTestOrganization } from "@/tests/integration/organizations";

/**
 * Integration test di `clientsWithLastContact` su PostgreSQL reale: groupBy
 * con _max e filtri su soft delete / stato cliente.
 *
 * Il DB è condiviso: ogni riga creata porta un marcatore univoco nel nome e
 * il cleanup cancella solo quelle; le asserzioni filtrano per gli id creati
 * qui, mai sull'intero risultato.
 */

let marker: string;
let clientIds: string[] = [];
let commIds: string[] = [];

beforeEach(() => {
  marker = `integ-recontact-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  clientIds = [];
  commIds = [];
});

afterEach(async () => {
  await prisma.communication.deleteMany({ where: { id: { in: commIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function creaCliente(
  nome: string,
  over: { status?: "active" | "archived"; deletedAt?: Date } = {},
) {
  const c = await prisma.client.create({
    data: {
      name: `${nome} ${marker}`,
      status: over.status ?? "active",
      deletedAt: over.deletedAt ?? null,
    },
  });
  clientIds.push(c.id);
  return c;
}

async function creaComunicazione(
  clientId: string,
  occurredAt: Date,
  over: { deletedAt?: Date } = {},
) {
  const k = await prisma.communication.create({
    data: {
      clientId,
      kind: "email",
      direction: "outbound",
      body: `test ${marker}`,
      occurredAt,
      deletedAt: over.deletedAt ?? null,
    },
  });
  commIds.push(k.id);
  return k;
}

/** Solo le righe dei clienti creati da questo test, indicizzate per id. */
function perId(rows: repo.ClientLastContactRow[]) {
  const mie = new Set(clientIds);
  return new Map(rows.filter((r) => mie.has(r.clientId)).map((r) => [r.clientId, r]));
}

describe("communication.repository clientsWithLastContact()", () => {
  it("prende la comunicazione più recente per cliente, null per chi non ne ha", async () => {
    const conStorico = await creaCliente("Con storico");
    const maiSentito = await creaCliente("Mai sentito");
    await creaComunicazione(conStorico.id, new Date("2026-05-01T10:00:00Z"));
    await creaComunicazione(conStorico.id, new Date("2026-07-15T10:00:00Z"));
    await creaComunicazione(conStorico.id, new Date("2026-06-10T10:00:00Z"));

    const righe = perId(await repo.clientsWithLastContact());

    expect(righe.get(conStorico.id)?.lastContactAt).toEqual(
      new Date("2026-07-15T10:00:00Z"),
    );
    expect(righe.get(maiSentito.id)?.lastContactAt).toBeNull();
  });

  it("ignora le comunicazioni soft-deleted", async () => {
    const cliente = await creaCliente("Solo cancellate");
    await creaComunicazione(cliente.id, new Date("2026-07-01T10:00:00Z"), {
      deletedAt: new Date(),
    });

    const righe = perId(await repo.clientsWithLastContact());

    // La comunicazione cancellata non conta: il cliente risulta mai contattato.
    expect(righe.get(cliente.id)?.lastContactAt).toBeNull();
  });

  it("esclude i clienti non attivi e quelli soft-deleted", async () => {
    const archiviato = await creaCliente("Archiviato", { status: "archived" });
    const cancellato = await creaCliente("Cancellato", { deletedAt: new Date() });

    const righe = perId(await repo.clientsWithLastContact());

    expect(righe.has(archiviato.id)).toBe(false);
    expect(righe.has(cancellato.id)).toBe(false);
  });
});

describe("search (full-text) per azienda", () => {
  it("dentro B trova solo la comunicazione di B", async () => {
    const parola = `zintegfulltext${Date.now()}`;
    const orgs: string[] = [];
    const crea = async (nome: string) => {
      const o = await createTestOrganization({ data: { name: `ZIntegTest Full ${nome}` } });
      orgs.push(o.id);
      const c = await platformDb.client.create({ data: { organizationId: o.id, name: `Cliente ${nome}` } });
      const k = await platformDb.communication.create({
        data: {
          organizationId: o.id,
          clientId: c.id,
          kind: "email",
          direction: "outbound",
          body: parola,
          occurredAt: new Date("2001-02-03T10:00:00Z"),
        },
      });
      return { orgId: o.id, commId: k.id };
    };
    try {
      const a = await crea("A");
      const b = await crea("B");
      const inB = await withOrganization(b.orgId, () => repo.search(parola, undefined, 10));
      expect(inB.map((r) => r.id)).toEqual([b.commId]);
      const inA = await withOrganization(a.orgId, () => repo.search(parola, undefined, 10));
      expect(inA.map((r) => r.id)).toEqual([a.commId]);
    } finally {
      for (const id of orgs) {
        await platformDb.communication.deleteMany({ where: { organizationId: id } });
        await platformDb.client.deleteMany({ where: { organizationId: id } });
        await deleteTestOrganization({ where: { id } });
      }
    }
  });
});
