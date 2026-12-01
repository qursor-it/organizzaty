import { PaymentStatus, type Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { accountBalance } from "@/modules/money/money.balance";
import type {
  CompanyPaymentRow,
  PersonalClientData,
  PersonalInvoiceData,
  PersonalTaxPaymentData,
  PickableAccount,
  SelectedAccount,
  TaxRates,
} from "./personal-finance.types";
import { displayUserName } from "@/lib/user-name";

/**
 * Repository della finanza personale. PRIVACY VERA: ogni funzione riceve
 * `userId` e lo mette nel `where` — un record altrui non è mai raggiungibile
 * da qui, indipendentemente dal ruolo del chiamante (il service passa sempre
 * actor.id). Le letture "aziendali" sono limitate alle fatture EMESSE
 * dall'utente (Invoice.issuedByUserId = userId).
 */

/** Percentuali e conti della finanza personale stanno sulla membership: sono di quest'azienda. */
const membershipKey = async (userId: string) => ({
  organizationId_userId: { organizationId: await currentOrganizationId(), userId },
});

type ClientRow = Prisma.PersonalClientGetPayload<true>;
type InvoiceRow = Prisma.PersonalInvoiceGetPayload<true>;
type TaxPaymentRow = Prisma.PersonalTaxPaymentGetPayload<true>;

function mapInvoice(row: InvoiceRow): PersonalInvoiceData {
  return {
    ...row,
    amount: row.amount.toNumber(),
    taxPercent: row.taxPercent?.toNumber() ?? null,
  };
}

function mapTaxPayment(row: TaxPaymentRow): PersonalTaxPaymentData {
  return { ...row, amount: row.amount.toNumber() };
}

/* ── Clienti personali ── */

export async function listClients(userId: string): Promise<PersonalClientData[]> {
  return prisma.personalClient.findMany({
    where: { userId, deletedAt: null },
    orderBy: { name: "asc" },
  });
}

export async function findClientById(
  userId: string,
  id: string,
): Promise<PersonalClientData | null> {
  return prisma.personalClient.findFirst({ where: { id, userId, deletedAt: null } });
}

/** Nomi cliente per id (inclusi i soft-deleted: le fatture li mostrano ancora). */
export async function clientNamesByIds(
  userId: string,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.personalClient.findMany({
    where: { id: { in: ids }, userId },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function createClient(
  userId: string,
  data: Omit<ClientRow, "id" | "organizationId" | "userId" | "createdAt" | "updatedAt" | "deletedAt">,
  db: DbClient = prisma,
): Promise<PersonalClientData> {
  return db.personalClient.create({ data: { ...data, userId } });
}

export async function updateClient(
  userId: string,
  id: string,
  data: Partial<Omit<ClientRow, "id" | "organizationId" | "userId" | "createdAt" | "updatedAt" | "deletedAt">>,
  db: DbClient = prisma,
): Promise<void> {
  await db.personalClient.updateMany({ where: { id, userId, deletedAt: null }, data });
}

export async function softDeleteClient(
  userId: string,
  id: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.personalClient.updateMany({
    where: { id, userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
}

/* ── Fatture personali ── */

/** Fatture EMESSE nella finestra (per la tabella e il fatturato dell'anno). */
export async function listInvoicesByIssueDate(
  userId: string,
  from: Date,
  to: Date,
): Promise<PersonalInvoiceData[]> {
  const rows = await prisma.personalInvoice.findMany({
    where: { userId, deletedAt: null, issueDate: { gte: from, lt: to } },
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(mapInvoice);
}

/** Fatture INCASSATE nella finestra (per incassato e serie mensile). */
export async function listInvoicesPaidBetween(
  userId: string,
  from: Date,
  to: Date,
): Promise<PersonalInvoiceData[]> {
  const rows = await prisma.personalInvoice.findMany({
    where: {
      userId,
      deletedAt: null,
      status: "paid",
      paidAt: { gte: from, lt: to },
    },
    orderBy: { paidAt: "asc" },
  });
  return rows.map(mapInvoice);
}

export async function findInvoiceById(
  userId: string,
  id: string,
): Promise<PersonalInvoiceData | null> {
  const row = await prisma.personalInvoice.findFirst({
    where: { id, userId, deletedAt: null },
  });
  return row ? mapInvoice(row) : null;
}

/** Numero dell'ultima fattura creata (per il suggerimento del prossimo). */
export async function latestInvoiceNumber(userId: string): Promise<string | null> {
  const row = await prisma.personalInvoice.findFirst({
    where: { userId, deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: { number: true },
  });
  return row?.number ?? null;
}

/**
 * True se il numero è già usato dall'utente. INCLUDE le fatture nel cestino:
 * il vincolo unique [userId, number] non distingue i soft-delete.
 */
export async function invoiceNumberExists(
  userId: string,
  number: string,
  excludeId?: string,
): Promise<boolean> {
  const row = await prisma.personalInvoice.findFirst({
    where: { userId, number, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  return row !== null;
}

export async function createInvoice(
  userId: string,
  data: {
    personalClientId: string;
    number: string;
    issueDate: Date;
    description: string;
    amount: number;
    currency: string;
    notes?: string | null;
    toAccountId: string;
    taxPercent: number;
  },
  db: DbClient = prisma,
): Promise<PersonalInvoiceData> {
  const row = await db.personalInvoice.create({ data: { ...data, userId } });
  return mapInvoice(row);
}

export async function updateInvoice(
  userId: string,
  id: string,
  data: Partial<{
    personalClientId: string;
    number: string;
    issueDate: Date;
    description: string;
    amount: number;
    currency: string;
    notes: string | null;
    status: InvoiceRow["status"];
    paidAt: Date | null;
    toAccountId: string | null;
    taxPercent: number | null;
  }>,
  db: DbClient = prisma,
): Promise<void> {
  await db.personalInvoice.updateMany({ where: { id, userId, deletedAt: null }, data });
}

export async function softDeleteInvoice(
  userId: string,
  id: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.personalInvoice.updateMany({
    where: { id, userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
}

/* ── Versamenti tasse ── */

export async function listTaxPaymentsBetween(
  userId: string,
  from: Date,
  to: Date,
): Promise<PersonalTaxPaymentData[]> {
  const rows = await prisma.personalTaxPayment.findMany({
    where: { userId, deletedAt: null, paidAt: { gte: from, lt: to } },
    orderBy: { paidAt: "desc" },
  });
  return rows.map(mapTaxPayment);
}

export async function findTaxPaymentById(
  userId: string,
  id: string,
): Promise<PersonalTaxPaymentData | null> {
  const row = await prisma.personalTaxPayment.findFirst({
    where: { id, userId, deletedAt: null },
  });
  return row ? mapTaxPayment(row) : null;
}

export async function createTaxPayment(
  userId: string,
  data: { amount: number; currency: string; paidAt: Date; note?: string | null },
  db: DbClient = prisma,
): Promise<PersonalTaxPaymentData> {
  const row = await db.personalTaxPayment.create({ data: { ...data, userId } });
  return mapTaxPayment(row);
}

export async function softDeleteTaxPayment(
  userId: string,
  id: string,
  db: DbClient = prisma,
): Promise<void> {
  await db.personalTaxPayment.updateMany({
    where: { id, userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
}

/* ── Percentuali di accantonamento (colonne su Membership) ── */

export async function getTaxRates(userId: string): Promise<TaxRates> {
  const row = await prisma.membership.findUnique({
    where: await membershipKey(userId),
    select: { personalTaxRate: true, companyTaxRate: true },
  });
  return {
    personalTaxRate: row?.personalTaxRate?.toNumber() ?? null,
    companyTaxRate: row?.companyTaxRate?.toNumber() ?? null,
  };
}

export async function setTaxRates(
  userId: string,
  rates: { personalTaxRate?: number; companyTaxRate?: number },
  db: DbClient = prisma,
): Promise<void> {
  await db.membership.update({ where: await membershipKey(userId), data: rates });
}

/* ── Conti (MoneyAccount): selezione e saldi per la finanza personale ── */

/**
 * Conti attivi selezionabili nei 4 slot: i PROPRI (ownerUserId = userId)
 * sempre, per gli slot personali; i conti AZIENDALI (ownerUserId = null)
 * solo se `includeCompany` (l'utente ha accesso al modulo money). Non
 * include MAI i conti personali di un altro utente — `ownerUserId` nel
 * risultato basta alla UI per smistare un conto tra gruppo Personale
 * (ownerUserId = userId) e gruppo Aziendale (ownerUserId = null).
 */
export async function listPickableAccounts(
  userId: string,
  includeCompany: boolean,
): Promise<PickableAccount[]> {
  const rows = await prisma.moneyAccount.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      OR: [{ ownerUserId: userId }, ...(includeCompany ? [{ ownerUserId: null }] : [])],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, type: true, ownerUserId: true },
  });
  return rows;
}

export async function findAccountById(
  id: string,
): Promise<{ id: string; name: string; ownerUserId: string | null; isActive: boolean } | null> {
  return prisma.moneyAccount.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, ownerUserId: true, isActive: true },
  });
}

/** Saldo derivato di un conto (stessa regola del modulo money: iniziale + Σ in − Σ out). */
export async function accountWithBalance(id: string): Promise<SelectedAccount | null> {
  const account = await prisma.moneyAccount.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, ownerUserId: true, initialBalance: true },
  });
  if (!account) return null;
  const [incoming, outgoing] = await Promise.all([
    prisma.moneyMovement.aggregate({
      where: { toAccountId: id, deletedAt: null },
      _sum: { amount: true },
    }),
    prisma.moneyMovement.aggregate({
      where: { fromAccountId: id, deletedAt: null },
      _sum: { amount: true },
    }),
  ]);
  return {
    id: account.id,
    name: account.name,
    ownerUserId: account.ownerUserId,
    balance: accountBalance(
      account.initialBalance.toNumber(),
      incoming._sum.amount?.toNumber() ?? 0,
      outgoing._sum.amount?.toNumber() ?? 0,
    ),
  };
}

const ACCOUNT_SLOT_KEYS = [
  "personalMainAccountId",
  "personalTaxAccountId",
  "companyMainAccountId",
  "companyTaxAccountId",
] as const;

export type AccountSlots = Record<(typeof ACCOUNT_SLOT_KEYS)[number], string | null>;

/** I 4 conti scelti nella finanza personale (colonne su Membership). */
export async function getPersonalAccounts(userId: string): Promise<AccountSlots> {
  const row = await prisma.membership.findUnique({
    where: await membershipKey(userId),
    select: {
      personalMainAccountId: true,
      personalTaxAccountId: true,
      companyMainAccountId: true,
      companyTaxAccountId: true,
    },
  });
  return {
    personalMainAccountId: row?.personalMainAccountId ?? null,
    personalTaxAccountId: row?.personalTaxAccountId ?? null,
    companyMainAccountId: row?.companyMainAccountId ?? null,
    companyTaxAccountId: row?.companyTaxAccountId ?? null,
  };
}

export async function setPersonalAccounts(
  userId: string,
  accounts: Partial<AccountSlots>,
  db: DbClient = prisma,
): Promise<void> {
  const data: Partial<AccountSlots> = {};
  for (const key of ACCOUNT_SLOT_KEYS) {
    if (accounts[key] !== undefined) data[key] = accounts[key];
  }
  await db.membership.update({ where: await membershipKey(userId), data });
}

/* ── Fatture aziendali incassate dall'utente (sola lettura) ── */

/**
 * Pagamenti `received` incassati nella finestra sul conto AZIENDALE scelto
 * dall'utente (`MoneyMovement.toAccountId`), indipendentemente da chi ha
 * emesso la fattura collegata. `companyAccountId` vuoto (slot non impostato)
 * → nessuna query, lista vuota. Payment/MoneyMovement/Invoice non hanno
 * relation Prisma fra loro (FK libere): quattro passaggi batch per evitare
 * N+1 — pagamenti nella finestra, i movimenti collegati (filtro sul conto),
 * poi fatture e, in parallelo, i relativi clienti/utenti emittenti.
 */
export async function listCompanyPaymentsCollectedBetween(
  companyAccountId: string | null,
  from: Date,
  to: Date,
): Promise<CompanyPaymentRow[]> {
  if (!companyAccountId) return [];

  const payments = await prisma.payment.findMany({
    where: {
      deletedAt: null,
      status: PaymentStatus.received,
      paymentDate: { gte: from, lt: to },
      invoiceId: { not: null },
      moneyMovementId: { not: null },
    },
    orderBy: { paymentDate: "desc" },
    select: { id: true, amount: true, paymentDate: true, invoiceId: true, moneyMovementId: true },
  });
  if (payments.length === 0) return [];

  const movements = await prisma.moneyMovement.findMany({
    where: {
      id: { in: payments.map((p) => p.moneyMovementId as string) },
      toAccountId: companyAccountId,
      deletedAt: null,
    },
    select: { id: true },
  });
  const onMyAccount = new Set(movements.map((m) => m.id));
  const matched = payments.filter((p) => onMyAccount.has(p.moneyMovementId as string));
  if (matched.length === 0) return [];

  const invoices = await prisma.invoice.findMany({
    where: { id: { in: matched.map((p) => p.invoiceId as string) } },
    select: { id: true, number: true, clientId: true, issuedByUserId: true },
  });
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const clientIds = [...new Set(invoices.map((i) => i.clientId))];
  const userIds = [...new Set(invoices.map((i) => i.issuedByUserId))];
  const [clients, users] = await Promise.all([
    clientIds.length
      ? prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ]);
  const clientNameById = new Map(clients.map((c) => [c.id, c.name]));
  const userNameById = new Map(users.map((u) => [u.id, u.name]));

  return matched.map((p) => {
    const invoice = invoiceById.get(p.invoiceId as string);
    return {
      paymentId: p.id,
      paymentDate: p.paymentDate as Date,
      amount: p.amount.toNumber(),
      invoiceNumber: invoice?.number ?? null,
      clientName: invoice ? clientNameById.get(invoice.clientId) ?? null : null,
      issuedByName: invoice ? displayUserName(userNameById.get(invoice.issuedByUserId)) : null,
    };
  });
}
