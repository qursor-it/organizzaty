import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as invoiceRepo from "./invoice.repository";
import { listInvoicesQuerySchema } from "./invoice.schema";

/**
 * Integration test: verifica che Invoice.list() usi la relazione Prisma reale
 * verso Client (sort=client, search per nome cliente) invece delle vecchie
 * listSortedByClient()/searchOr() con round-trip preliminari.
 *
 * Il cleanup cancella solo le righe create da questo test (per id), non
 * l'intera tabella: il DB di sviluppo può avere altri dati collegati (es.
 * Project -> Client) che una deleteMany({}) romperebbe.
 */

let clientIds: string[] = [];
let invoiceIds: string[] = [];

beforeEach(() => {
  clientIds = [];
  invoiceIds = [];
});

afterEach(async () => {
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function createClient(name: string) {
  const c = await prisma.client.create({ data: { name } });
  clientIds.push(c.id);
  return c;
}

async function createInvoice(clientId: string, number: string) {
  const i = await prisma.invoice.create({
    data: {
      clientId,
      issuedByUserId: "test-user",
      numberingScope: "test-user",
      number,
      issuerTaxRegime: "ordinario",
    },
  });
  invoiceIds.push(i.id);
  return i;
}

describe("invoice.repository list()", () => {
  it("sort=client asc ordina per nome cliente e pagina correttamente", async () => {
    // Marker unico nel nome cliente + `search` per isolare la query dalle
    // altre fatture/clienti eventualmente già presenti nel DB condiviso.
    const alpha = await createClient("ZIntegTest Alpha SRL");
    const zeta = await createClient("ZIntegTest Zeta SRL");
    await createInvoice(zeta.id, "FT-001");
    await createInvoice(alpha.id, "FT-002");
    await createInvoice(alpha.id, "FT-003");

    const page1 = await invoiceRepo.list({
      page: 1,
      pageSize: 2,
      sort: "client",
      dir: "asc",
      search: "ZIntegTest",
    });
    expect(page1.total).toBe(3);
    expect(page1.items).toHaveLength(2);
    expect(page1.items.every((i) => i.clientId === alpha.id)).toBe(true);

    const page2 = await invoiceRepo.list({
      page: 2,
      pageSize: 2,
      sort: "client",
      dir: "asc",
      search: "ZIntegTest",
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].clientId).toBe(zeta.id);
  });

  it("search per numero fattura", async () => {
    const client = await createClient("ZIntegTest Cliente Ricerca");
    await createInvoice(client.id, "ZIntegTest-SPECIALE-1");
    await createInvoice(client.id, "ZIntegTest-ALTRO-1");

    const res = await invoiceRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest-SPECIALE" });
    expect(res.total).toBe(1);
    expect(res.items[0].number).toBe("ZIntegTest-SPECIALE-1");
  });

  it("search per nome cliente", async () => {
    const rossi = await createClient("ZIntegTest Rossi Consulting");
    const bianchi = await createClient("ZIntegTest Bianchi SRL");
    await createInvoice(rossi.id, "FT-100");
    await createInvoice(bianchi.id, "FT-101");

    const res = await invoiceRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest Rossi" });
    expect(res.total).toBe(1);
    expect(res.items[0].clientId).toBe(rossi.id);
  });
});

describe("invoice.repository list() — filtro progetto", () => {
  it("con projectId restituisce solo le fatture di quel progetto", async () => {
    const c = await createClient("Cliente Filtro Progetto");
    const projectId = `integ-proj-${Date.now()}`;
    const mia = await createInvoice(c.id, `PRJ-${Date.now()}-1`);
    await prisma.invoice.update({ where: { id: mia.id }, data: { projectId } });
    await createInvoice(c.id, `PRJ-${Date.now()}-2`);

    const res = await invoiceRepo.list(listInvoicesQuerySchema.parse({ projectId }));
    expect(res.items.map((i) => i.id)).toEqual([mia.id]);
  });
});
