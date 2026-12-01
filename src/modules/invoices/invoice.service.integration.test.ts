import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { createInvoiceFromQuote, duplicateInvoice } from "./invoice.service";

/**
 * Integration test: reserveInvoiceSequence è composto nella transazione di
 * createInvoiceFromQuote — se la fattura non viene creata, la sequenza
 * `invoiceNextSequence` dell'utente resta invariata (niente numeri bruciati).
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

let userId: string | undefined;
let clientId: string | undefined;
let quoteId: string | undefined;
let invoiceIds: string[] = [];

afterEach(async () => {
  const entityIds = [quoteId, ...invoiceIds].filter((x): x is string => !!x);
  if (entityIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  }
  await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  if (userId) {
    // Eventuale fattura creata per sbaglio dal flusso (non deve esistere).
    await prisma.invoice.deleteMany({ where: { issuedByUserId: userId } });
  }
  if (quoteId) await prisma.quote.deleteMany({ where: { id: quoteId } });
  if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
  if (userId) await platformDb.user.deleteMany({ where: { id: userId } });
  userId = clientId = quoteId = undefined;
  invoiceIds = [];
});

async function createOwnerWithSequence(nextSequence: number) {
  const user = await platformDb.user.create({
    data: {
      name: "ZIntegTest Owner Fatture",
      email: `zinteg-inv-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
      memberships: {
        create: {
          organizationId: TEST_ORGANIZATION_ID,
          role: Role.owner,
          invoicePrefix: "ZI",
          invoiceCurrentYear: new Date().getFullYear(),
          invoiceNextSequence: nextSequence,
        },
      },
      profile: { create: {} },
    },
  });
  userId = user.id;
  return user;
}

async function createQuote(status: "draft" | "accepted", issuedByUserId: string) {
  const client = await prisma.client.create({
    data: { name: "ZIntegTest Cliente Fatture" },
  });
  clientId = client.id;
  const quote = await prisma.quote.create({
    data: {
      clientId: client.id,
      issuedByUserId,
      number: `ZINTEG-Q-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      issuerTaxRegime: "ordinario",
      status,
    },
  });
  quoteId = quote.id;
  return quote;
}

async function getNextSequence(id: string): Promise<number | undefined> {
  const membership = await prisma.membership.findFirst({
    where: { userId: id },
    select: { invoiceNextSequence: true },
  });
  return membership?.invoiceNextSequence;
}

describe("createInvoiceFromQuote — numerazione composta nella transazione", () => {
  it("preventivo non accettato: nessuna fattura e sequenza invariata", async () => {
    const user = await createOwnerWithSequence(5);
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const quote = await createQuote("draft", user.id);

    await expect(createInvoiceFromQuote(actor, quote.id)).rejects.toThrow();

    expect(await getNextSequence(user.id)).toBe(5);
    const invoices = await prisma.invoice.findMany({ where: { quoteId: quote.id } });
    expect(invoices).toHaveLength(0);
  });

  it("create fattura fallita: rollback anche della sequenza riservata", async () => {
    const user = await createOwnerWithSequence(5);
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const quote = await createQuote("accepted", user.id);
    const year = new Date().getFullYear();

    // Occupa in anticipo il numero che reserveInvoiceSequence produrrà
    // (ZI-<anno>-005): la create della fattura violerà l'unique
    // [issuedByUserId, number] DENTRO la transazione.
    const collider = await prisma.invoice.create({
      data: {
        clientId: clientId!,
        issuedByUserId: user.id,
        numberingScope: user.id,
        number: `ZI-${year}-005`,
        issuerTaxRegime: "ordinario",
      },
    });
    invoiceIds.push(collider.id);

    await expect(createInvoiceFromQuote(actor, quote.id)).rejects.toThrow();

    // Rollback: sequenza non bruciata e preventivo ancora "accepted".
    expect(await getNextSequence(user.id)).toBe(5);
    const quoteAfter = await prisma.quote.findUnique({ where: { id: quote.id } });
    expect(quoteAfter?.status).toBe("accepted");
    const invoices = await prisma.invoice.findMany({
      where: { issuedByUserId: user.id },
    });
    expect(invoices).toHaveLength(1); // solo il collider pre-creato
  });

  it("doppia fatturazione dello stesso preventivo accettato: una sola fattura, la seconda lancia", async () => {
    const user = await createOwnerWithSequence(1);
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const quote = await createQuote("accepted", user.id);

    const first = await createInvoiceFromQuote(actor, quote.id);
    invoiceIds.push(first.id);

    // La write guardata su quoteRepo.changeStatus (expectedCurrent="accepted")
    // fa fallire la seconda chiamata: il preventivo è già "invoiced".
    await expect(createInvoiceFromQuote(actor, quote.id)).rejects.toThrow();

    const invoices = await prisma.invoice.findMany({ where: { quoteId: quote.id } });
    expect(invoices).toHaveLength(1);
    const quoteAfter = await prisma.quote.findUnique({ where: { id: quote.id } });
    expect(quoteAfter?.status).toBe("invoiced");
  });
});

describe("duplicateInvoice — numerazione reale e indipendenza dall'originale", () => {
  it("crea una bozza con numero nuovo e righe copiate, senza toccare l'originale", async () => {
    const user = await createOwnerWithSequence(10);
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const client = await prisma.client.create({
      data: { name: "ZIntegTest Cliente Duplica Fattura" },
    });
    clientId = client.id;
    const year = new Date().getFullYear();
    const source = await prisma.invoice.create({
      data: {
        clientId: client.id,
        issuedByUserId: user.id,
        numberingScope: user.id,
        number: `ZI-${year}-999`,
        issuerTaxRegime: "ordinario",
        taxRate: 22,
        status: "paid",
        currency: "EUR",
        subtotalAmount: 200,
        totalAmount: 244,
        taxAmount: 44,
        lines: {
          create: [{ position: 0, title: "Sviluppo", quantity: 2, unitPrice: 100, lineTotal: 200 }],
        },
      },
    });
    invoiceIds.push(source.id);

    const copy = await duplicateInvoice(actor, source.id);
    invoiceIds.push(copy.id);

    expect(copy.id).not.toBe(source.id);
    expect(copy.number).toBe(`ZI-${year}-010`);
    expect(copy.status).toBe("draft");
    expect(copy.quoteId).toBeNull();
    expect(copy.lines).toHaveLength(1);
    expect(copy.totalAmount).toBe(244);
    expect(await getNextSequence(user.id)).toBe(11);

    const sourceAfter = await prisma.invoice.findUnique({ where: { id: source.id } });
    expect(sourceAfter?.status).toBe("paid");
  });
});
