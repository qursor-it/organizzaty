import { afterEach, beforeEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role, type Prisma } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import * as repo from "./personal-finance.repository";

/**
 * Integration test del repository finanza personale su PostgreSQL reale.
 * Verifica soprattutto la PRIVACY VERA (filtro userId in ogni query), il
 * vincolo unique [userId, number] e l'aggregazione delle fatture aziendali
 * emesse dall'utente. Cleanup per id, come gli altri integration test.
 */

let userA: string;
let userB: string;
let cleanupPersonalClients: string[] = [];
let cleanupPersonalInvoices: string[] = [];
let cleanupTaxPayments: string[] = [];
let cleanupInvoices: string[] = [];
let cleanupPayments: string[] = [];
let cleanupClients: string[] = [];
let cleanupUsers: string[] = [];

beforeEach(() => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  userA = `pf-integ-a-${suffix}`;
  userB = `pf-integ-b-${suffix}`;
  cleanupPersonalClients = [];
  cleanupPersonalInvoices = [];
  cleanupTaxPayments = [];
  cleanupInvoices = [];
  cleanupPayments = [];
  cleanupClients = [];
  cleanupUsers = [];
});

afterEach(async () => {
  await prisma.payment.deleteMany({ where: { id: { in: cleanupPayments } } });
  await prisma.invoice.deleteMany({ where: { id: { in: cleanupInvoices } } });
  await prisma.client.deleteMany({ where: { id: { in: cleanupClients } } });
  await prisma.personalInvoice.deleteMany({
    where: { id: { in: cleanupPersonalInvoices } },
  });
  await prisma.personalClient.deleteMany({
    where: { id: { in: cleanupPersonalClients } },
  });
  await prisma.personalTaxPayment.deleteMany({
    where: { id: { in: cleanupTaxPayments } },
  });
  await platformDb.user.deleteMany({ where: { id: { in: cleanupUsers } } });
});

async function seedPersonalClient(userId: string, name = "ZIntegTest Cliente") {
  const row = await prisma.personalClient.create({ data: { userId, name } });
  cleanupPersonalClients.push(row.id);
  return row;
}

async function seedPersonalInvoice(
  userId: string,
  over: Partial<Prisma.PersonalInvoiceUncheckedCreateInput> = {},
) {
  const client = await seedPersonalClient(userId);
  const row = await prisma.personalInvoice.create({
    data: {
      userId,
      personalClientId: client.id,
      number: `ZI-${Math.random().toString(36).slice(2, 8)}`,
      issueDate: new Date("2026-03-10T00:00:00.000Z"),
      description: "ZIntegTest prestazione",
      amount: 1000,
      ...over,
    },
  });
  cleanupPersonalInvoices.push(row.id);
  return row;
}

const YEAR_FROM = new Date("2025-12-31T23:00:00.000Z"); // 2026 in ora Roma (CET)
const YEAR_TO = new Date("2026-12-31T23:00:00.000Z");

describe("personal-finance.repository — privacy per userId", () => {
  it("le liste di un utente non vedono MAI i dati di un altro", async () => {
    await seedPersonalClient(userA, "ZIntegTest Mio");
    await seedPersonalClient(userB, "ZIntegTest Altrui");
    await seedPersonalInvoice(userA);
    await seedPersonalInvoice(userB);
    const tp = await prisma.personalTaxPayment.create({
      data: { userId: userB, amount: 100, paidAt: new Date("2026-05-01") },
    });
    cleanupTaxPayments.push(tp.id);

    const clients = await repo.listClients(userA);
    expect(clients.every((c) => c.userId === userA)).toBe(true);
    expect(clients.some((c) => c.name === "ZIntegTest Altrui")).toBe(false);

    const invoices = await repo.listInvoicesByIssueDate(userA, YEAR_FROM, YEAR_TO);
    expect(invoices.every((i) => i.userId === userA)).toBe(true);

    const payments = await repo.listTaxPaymentsBetween(userA, YEAR_FROM, YEAR_TO);
    expect(payments).toHaveLength(0);
  });

  it("findClientById/findInvoiceById di record altrui: null", async () => {
    const otherClient = await seedPersonalClient(userB);
    const otherInvoice = await seedPersonalInvoice(userB);
    expect(await repo.findClientById(userA, otherClient.id)).toBeNull();
    expect(await repo.findInvoiceById(userA, otherInvoice.id)).toBeNull();
  });

  it("update/softDelete scoped su userId: un utente non tocca i record altrui", async () => {
    const other = await seedPersonalInvoice(userB, { description: "originale" });
    await repo.updateInvoice(userA, other.id, { description: "hackerata" });
    await repo.softDeleteInvoice(userA, other.id);
    const row = await prisma.personalInvoice.findUniqueOrThrow({
      where: { id: other.id },
    });
    expect(row.description).toBe("originale");
    expect(row.deletedAt).toBeNull();
  });
});

describe("personal-finance.repository — numerazione", () => {
  it("lo stesso numero è consentito a utenti diversi ma non allo stesso utente", async () => {
    await seedPersonalInvoice(userA, { number: "001/2026" });
    // Altro utente, stesso numero: ok.
    await seedPersonalInvoice(userB, { number: "001/2026" });
    // Stesso utente, stesso numero: il vincolo unique lo blocca.
    await expect(seedPersonalInvoice(userA, { number: "001/2026" })).rejects.toThrow();
  });

  it("invoiceNumberExists vede anche i soft-delete (il vincolo unique li include)", async () => {
    const inv = await seedPersonalInvoice(userA, { number: "002/2026" });
    await prisma.personalInvoice.update({
      where: { id: inv.id },
      data: { deletedAt: new Date() },
    });
    expect(await repo.invoiceNumberExists(userA, "002/2026")).toBe(true);
    expect(await repo.invoiceNumberExists(userA, "002/2026", inv.id)).toBe(false);
  });

  it("latestInvoiceNumber ritorna il numero della fattura creata più di recente", async () => {
    await seedPersonalInvoice(userA, { number: "005/2026" });
    await new Promise((r) => setTimeout(r, 5));
    await seedPersonalInvoice(userA, { number: "006/2026" });
    expect(await repo.latestInvoiceNumber(userA)).toBe("006/2026");
  });
});

describe("personal-finance.repository — finestre temporali", () => {
  it("listInvoicesByIssueDate: bordi [from, to) e fuori finestra esclusi", async () => {
    const atFrom = await seedPersonalInvoice(userA, { issueDate: YEAR_FROM });
    await seedPersonalInvoice(userA, { issueDate: YEAR_TO });
    await seedPersonalInvoice(userA, {
      issueDate: new Date("2025-06-01T00:00:00.000Z"),
    });
    const rows = await repo.listInvoicesByIssueDate(userA, YEAR_FROM, YEAR_TO);
    expect(rows.map((r) => r.id)).toEqual([atFrom.id]);
  });

  it("listInvoicesPaidBetween: solo paid con paidAt in finestra", async () => {
    const paid = await seedPersonalInvoice(userA, {
      status: "paid",
      paidAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    await seedPersonalInvoice(userA, {
      status: "paid",
      paidAt: new Date("2025-04-01T00:00:00.000Z"),
    });
    await seedPersonalInvoice(userA, { status: "issued" });
    const rows = await repo.listInvoicesPaidBetween(userA, YEAR_FROM, YEAR_TO);
    expect(rows.map((r) => r.id)).toEqual([paid.id]);
    expect(rows[0].amount).toBe(1000);
  });
});

describe("personal-finance.repository — pagamenti aziendali incassati sul conto dell'utente", () => {
  let accountIds: string[] = [];
  let movementIds: string[] = [];

  afterEach(async () => {
    await prisma.moneyMovement.deleteMany({ where: { id: { in: movementIds } } });
    await prisma.moneyAccount.deleteMany({ where: { id: { in: accountIds } } });
    accountIds = [];
    movementIds = [];
  });

  async function seedCompanyAccount() {
    const row = await prisma.moneyAccount.create({
      data: { name: `ZIntegTest Conto aziendale ${Math.random().toString(36).slice(2, 8)}` },
    });
    accountIds.push(row.id);
    return row;
  }

  async function seedInvoice(
    issuedByUserId: string,
    over: Partial<Prisma.InvoiceUncheckedCreateInput> = {},
  ) {
    const client = await prisma.client.create({
      data: { name: `ZIntegTest Azienda ${Math.random().toString(36).slice(2, 8)}` },
    });
    cleanupClients.push(client.id);
    const row = await prisma.invoice.create({
      data: {
        clientId: client.id,
        issuedByUserId,
        numberingScope: issuedByUserId,
        number: `ZC-${Math.random().toString(36).slice(2, 10)}`,
        issuerTaxRegime: "forfettario",
        status: "issued",
        issueDate: new Date("2026-02-01T00:00:00.000Z"),
        totalAmount: 2000,
        ...over,
      },
    });
    cleanupInvoices.push(row.id);
    return { invoice: row, client };
  }

  /** Pagamento `received` con il movimento di accredito già collegato (come dopo un incasso reale). */
  async function seedCollectedPayment(
    invoiceId: string,
    clientId: string,
    toAccountId: string,
    paymentDate = new Date("2026-03-15T00:00:00.000Z"),
  ) {
    const movement = await prisma.moneyMovement.create({
      data: { toAccountId, amount: 500, movementDate: paymentDate },
    });
    movementIds.push(movement.id);
    const payment = await prisma.payment.create({
      data: {
        clientId,
        invoiceId,
        amount: 500,
        method: "bank_transfer",
        status: "received",
        paymentDate,
        moneyMovementId: movement.id,
      },
    });
    cleanupPayments.push(payment.id);
    return payment;
  }

  it("fattura emessa da un altro utente, incassata sul mio conto aziendale: inclusa", async () => {
    const account = await seedCompanyAccount();
    const { invoice, client } = await seedInvoice(userB);
    await seedCollectedPayment(invoice.id, client.id, account.id);

    const rows = await repo.listCompanyPaymentsCollectedBetween(account.id, YEAR_FROM, YEAR_TO);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: 500,
      invoiceNumber: invoice.number,
      clientName: client.name,
    });
  });

  it("fattura emessa da un utente che non si legge: Ex membro", async () => {
    const account = await seedCompanyAccount();
    const { invoice, client } = await seedInvoice(`ghost-${Math.random().toString(36).slice(2)}`);
    await seedCollectedPayment(invoice.id, client.id, account.id);

    const rows = await repo.listCompanyPaymentsCollectedBetween(account.id, YEAR_FROM, YEAR_TO);
    expect(rows).toHaveLength(1);
    expect(rows[0].issuedByName).toBe("Ex membro");
  });

  it("fattura emessa da me ma incassata su un conto che non è il mio slot aziendale: esclusa", async () => {
    const myAccount = await seedCompanyAccount();
    const otherAccount = await seedCompanyAccount();
    const { invoice, client } = await seedInvoice(userA);
    await seedCollectedPayment(invoice.id, client.id, otherAccount.id);

    const rows = await repo.listCompanyPaymentsCollectedBetween(
      myAccount.id,
      YEAR_FROM,
      YEAR_TO,
    );
    expect(rows).toHaveLength(0);
  });

  it("incasso fuori dall'anno selezionato: escluso", async () => {
    const account = await seedCompanyAccount();
    const { invoice, client } = await seedInvoice(userA);
    await seedCollectedPayment(
      invoice.id,
      client.id,
      account.id,
      new Date("2025-03-15T00:00:00.000Z"),
    );

    const rows = await repo.listCompanyPaymentsCollectedBetween(account.id, YEAR_FROM, YEAR_TO);
    expect(rows).toHaveLength(0);
  });

  it("nessun conto aziendale impostato: nessuna query, lista vuota", async () => {
    const rows = await repo.listCompanyPaymentsCollectedBetween(null, YEAR_FROM, YEAR_TO);
    expect(rows).toEqual([]);
  });
});

describe("personal-finance.repository — percentuali sulla membership", () => {
  it("get su membership senza valori: null; set scrive sulla membership; get rilegge i numeri", async () => {
    // La membership ha una FK reale verso User: serve un utente vero, con la sua membership.
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest PF",
        email: `${userA}@integ.test`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.member } },
      },
    });
    cleanupUsers.push(user.id);
    expect(await repo.getTaxRates(user.id)).toEqual({
      personalTaxRate: null,
      companyTaxRate: null,
    });
    await repo.setTaxRates(user.id, { personalTaxRate: 30 });
    await repo.setTaxRates(user.id, { companyTaxRate: 21.5 });
    expect(await repo.getTaxRates(user.id)).toEqual({
      personalTaxRate: 30,
      companyTaxRate: 21.5,
    });
  });
});

describe("personal-finance.repository — conti (MoneyAccount)", () => {
  let accountIds: string[] = [];

  afterEach(async () => {
    await prisma.moneyMovement.deleteMany({
      where: {
        OR: [
          { toAccountId: { in: accountIds } },
          { fromAccountId: { in: accountIds } },
        ],
      },
    });
    await prisma.moneyAccount.deleteMany({ where: { id: { in: accountIds } } });
    accountIds = [];
  });

  async function seedAccount(
    over: Partial<Prisma.MoneyAccountUncheckedCreateInput> = {},
  ) {
    const row = await prisma.moneyAccount.create({
      data: {
        name: `ZIntegTest Conto ${Math.random().toString(36).slice(2, 8)}`,
        ...over,
      },
    });
    accountIds.push(row.id);
    return row;
  }

  it("listPickableAccounts: solo i propri senza includeCompany; propri + aziendali (MAI quelli altrui) con includeCompany", async () => {
    const mine = await seedAccount({ ownerUserId: userA });
    const other = await seedAccount({ ownerUserId: userB });
    const company = await seedAccount();
    await seedAccount({ ownerUserId: userA, isActive: false });

    const ownOnly = await repo.listPickableAccounts(userA, false);
    const ownIds = ownOnly.map((a) => a.id);
    expect(ownIds).toEqual([mine.id]);

    const withCompany = await repo.listPickableAccounts(userA, true);
    const withCompanyIds = withCompany.map((a) => a.id);
    expect(withCompanyIds).toEqual(expect.arrayContaining([mine.id, company.id]));
    // Il conto personale di un ALTRO utente non è mai selezionabile, con o senza accesso money.
    expect(withCompanyIds).not.toContain(other.id);
  });

  it("accountWithBalance: saldo derivato = iniziale + entrate − uscite", async () => {
    const account = await seedAccount({ ownerUserId: userA, initialBalance: 100 });
    await prisma.moneyMovement.create({
      data: { toAccountId: account.id, amount: 500, movementDate: new Date() },
    });
    await prisma.moneyMovement.create({
      data: { fromAccountId: account.id, amount: 150, movementDate: new Date() },
    });
    const res = await repo.accountWithBalance(account.id);
    expect(res?.balance).toBe(450);
  });

  it("get/setPersonalAccounts sulla membership: i 4 slot", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest Conti",
        email: `${userA}-conti@integ.test`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.member } },
      },
    });
    cleanupUsers.push(user.id);
    const account = await seedAccount({ ownerUserId: user.id });
    const company = await seedAccount();

    expect(await repo.getPersonalAccounts(user.id)).toEqual({
      personalMainAccountId: null,
      personalTaxAccountId: null,
      companyMainAccountId: null,
      companyTaxAccountId: null,
    });
    await repo.setPersonalAccounts(user.id, { personalMainAccountId: account.id });
    await repo.setPersonalAccounts(user.id, {
      personalTaxAccountId: account.id,
      companyMainAccountId: company.id,
      companyTaxAccountId: company.id,
    });
    expect(await repo.getPersonalAccounts(user.id)).toEqual({
      personalMainAccountId: account.id,
      personalTaxAccountId: account.id,
      companyMainAccountId: company.id,
      companyTaxAccountId: company.id,
    });
    // Azzeramento esplicito, uno slot alla volta.
    await repo.setPersonalAccounts(user.id, { personalTaxAccountId: null });
    expect((await repo.getPersonalAccounts(user.id)).personalTaxAccountId).toBeNull();
  });
});
