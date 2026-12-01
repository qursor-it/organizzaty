import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbClient } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { accountBalance } from "./money.balance";
import {
  resolveMovementCounterpart,
  type CounterpartMaps,
} from "./money.counterpart";
import type {
  CreateAccountInput,
  MoneyAccountData,
  MoneyAccountWithBalance,
  MoneyMovementData,
  ListMovementsQuery,
  MovementsTotals,
  PaginatedMovements,
} from "./money.types";

type AccountRow = Prisma.MoneyAccountGetPayload<true>;
type MovementRow = Prisma.MoneyMovementGetPayload<true>;

function mapAccount(row: AccountRow): MoneyAccountData {
  return { ...row, initialBalance: row.initialBalance.toNumber() };
}

function mapMovement(row: MovementRow): MoneyMovementData {
  return { ...row, amount: row.amount.toNumber() };
}

export async function createAccount(
  data: CreateAccountInput,
): Promise<MoneyAccountData> {
  return mapAccount(await prisma.moneyAccount.create({ data }));
}

export async function updateAccount(
  id: string,
  data: Partial<CreateAccountInput>,
): Promise<MoneyAccountData> {
  return mapAccount(await prisma.moneyAccount.update({ where: { id }, data }));
}

export async function deactivateAccount(id: string): Promise<MoneyAccountData> {
  return mapAccount(
    await prisma.moneyAccount.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date() },
    }),
  );
}

/**
 * Solo conti AZIENDALI (ownerUserId: null): ogni funzione del modulo money
 * passa da qui per get/update/delete, quindi un id di conto personale è
 * trattato come inesistente ovunque fuori dalla finanza personale, senza
 * bisogno di un controllo ripetuto in ogni service. Non la usa
 * `accountExists` (sotto), che deve restare valida anche per i conti
 * personali: la usano i movimenti automatici, pensati per funzionare con
 * entrambi i tipi di conto.
 */
export async function findAccountById(
  id: string,
): Promise<MoneyAccountData | null> {
  const row = await prisma.moneyAccount.findFirst({
    where: { id, deletedAt: null, ownerUserId: null },
  });
  return row ? mapAccount(row) : null;
}

export async function accountExists(
  id: string,
  db: DbClient = prisma,
): Promise<boolean> {
  const row = await db.moneyAccount.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  return row !== null;
}

/** Saldo derivato: initialBalance + Σ entrate − Σ uscite (esclusi i cancellati). */
export async function computeBalance(account: MoneyAccountData): Promise<number> {
  const [incoming, outgoing] = await Promise.all([
    prisma.moneyMovement.aggregate({
      where: { toAccountId: account.id, deletedAt: null },
      _sum: { amount: true },
    }),
    prisma.moneyMovement.aggregate({
      where: { fromAccountId: account.id, deletedAt: null },
      _sum: { amount: true },
    }),
  ]);
  return accountBalance(
    account.initialBalance,
    incoming._sum.amount?.toNumber() ?? 0,
    outgoing._sum.amount?.toNumber() ?? 0,
  );
}

export async function listAccountsWithBalances(): Promise<
  MoneyAccountWithBalance[]
> {
  // 3 query totali (no N+1): elenco conti + somme entrate/uscite raggruppate
  // per conto, poi il saldo si compone in memoria.
  const [rows, incoming, outgoing] = await Promise.all([
    // Solo conti aziendali: i personali vivono esclusivamente nella finanza
    // personale (vedi commento di findAccountById sopra).
    prisma.moneyAccount.findMany({
      where: { deletedAt: null, ownerUserId: null },
      orderBy: { name: "asc" },
    }),
    prisma.moneyMovement.groupBy({
      by: ["toAccountId"],
      where: { deletedAt: null, toAccountId: { not: null } },
      _sum: { amount: true },
    }),
    prisma.moneyMovement.groupBy({
      by: ["fromAccountId"],
      where: { deletedAt: null, fromAccountId: { not: null } },
      _sum: { amount: true },
    }),
  ]);

  const incomingByAccount = new Map(
    incoming.map((g) => [g.toAccountId, g._sum.amount?.toNumber() ?? 0]),
  );
  const outgoingByAccount = new Map(
    outgoing.map((g) => [g.fromAccountId, g._sum.amount?.toNumber() ?? 0]),
  );

  return rows.map(mapAccount).map((a) => ({
    ...a,
    balance: accountBalance(
      a.initialBalance,
      incomingByAccount.get(a.id) ?? 0,
      outgoingByAccount.get(a.id) ?? 0,
    ),
  }));
}

export async function createMovement(data: {
  fromAccountId?: string | null;
  toAccountId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  invoiceId?: string | null;
  paymentId?: string | null;
  expenseId?: string | null;
  personalInvoiceId?: string | null;
  amount: number;
  movementDate: Date;
  reason?: string | null;
  notes?: string | null;
  createdById: string | null;
}, db: DbClient = prisma): Promise<MoneyMovementData> {
  return mapMovement(await db.moneyMovement.create({ data }));
}

/**
 * Movimenti (non cancellati) collegati a una fattura personale, nell'ordine
 * di creazione: la finanza personale li usa per nettare l'intera storia
 * dell'incasso quando deve stornarlo (vedi personal-finance.service
 * `computeReversalPairs`), invece di marcare ogni movimento come "già
 * stornato".
 */
export async function listMovementsByPersonalInvoiceId(
  personalInvoiceId: string,
  db: DbClient = prisma,
): Promise<
  (Pick<MoneyMovementData, "fromAccountId" | "toAccountId" | "amount" | "reason"> & {
    createdAt: Date;
  })[]
> {
  const rows = await db.moneyMovement.findMany({
    where: { personalInvoiceId, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: { fromAccountId: true, toAccountId: true, amount: true, reason: true, createdAt: true },
  });
  return rows.map((r) => ({ ...r, amount: r.amount.toNumber() }));
}

export async function findMovementById(
  id: string,
  db: DbClient = prisma,
): Promise<MoneyMovementData | null> {
  const row = await db.moneyMovement.findFirst({
    where: { id, deletedAt: null },
  });
  return row ? mapMovement(row) : null;
}

/**
 * Movimenti attivi (non cancellati) collegati a una spesa o a un incasso, per
 * `expenseId`/`paymentId`. Non basta `moneyMovementId` dell'entità: altri
 * movimenti (es. gli accantonamenti fiscali di un incasso) si agganciano solo
 * dal lato del movimento, e archiviare l'entità deve toglierli tutti.
 */
export async function listActiveMovementsByLink(
  link: { expenseId: string } | { paymentId: string },
  db: DbClient = prisma,
): Promise<MoneyMovementData[]> {
  const rows = await db.moneyMovement.findMany({
    where: { ...link, deletedAt: null },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(mapMovement);
}

export async function softDeleteMovement(
  id: string,
  db: DbClient = prisma,
): Promise<MoneyMovementData> {
  return mapMovement(
    await db.moneyMovement.update({
      where: { id },
      data: { deletedAt: new Date() },
    }),
  );
}

/**
 * Id di tutti i conti personali esistenti (ownerUserId valorizzato,
 * cancellati compresi: la natura privata di un conto non cambia nel tempo).
 * Serve solo a `buildWhere`, per escludere dall'elenco /soldi i movimenti che
 * non toccano nessun conto aziendale.
 */
async function personalAccountIds(): Promise<string[]> {
  const rows = await prisma.moneyAccount.findMany({
    where: { ownerUserId: { not: null } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

function buildWhere(
  query: ListMovementsQuery,
  personalIds: string[],
): Prisma.MoneyMovementWhereInput {
  const where: Prisma.MoneyMovementWhereInput = { deletedAt: null };
  // L'elenco /soldi è aziendale: un movimento dove ogni lato presente è
  // personale (o assente) non tocca l'azienda e non ci deve comparire — i
  // conti personali vivono solo nella finanza personale (CLAUDE.md).
  if (personalIds.length > 0) {
    where.NOT = {
      AND: [
        { OR: [{ fromAccountId: null }, { fromAccountId: { in: personalIds } }] },
        { OR: [{ toAccountId: null }, { toAccountId: { in: personalIds } }] },
      ],
    };
  }
  if (query.clientId) where.clientId = query.clientId;
  if (query.from || query.to) {
    // `to` è inclusivo dell'intera giornata: la data arriva come mezzanotte
    // (UTC) e un movimento di quella sera non deve restare fuori.
    where.movementDate = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lt: new Date(query.to.getTime() + 24 * 60 * 60 * 1000) } : {}),
    };
  }

  // Conto e ricerca sono due OR distinti e vanno in AND fra loro: scritti
  // entrambi su `where.OR` il secondo cancellerebbe il primo, e cercare un
  // testo mostrerebbe i movimenti di tutti i conti.
  const filtri: Prisma.MoneyMovementWhereInput[] = [];
  if (query.accountId) {
    filtri.push({
      OR: [
        { fromAccountId: query.accountId },
        { toAccountId: query.accountId },
      ],
    });
  }
  if (query.search) {
    const contains = { contains: query.search, mode: "insensitive" as const };
    filtri.push({ OR: [{ reason: contains }, { notes: contains }] });
  }
  if (filtri.length > 0) where.AND = filtri;
  return where;
}

/**
 * Fattura e cliente della pagina di movimenti, caricati a lotti.
 *
 * `MoneyMovement` non ha relation Prisma verso pagamenti, fatture e clienti
 * (solo id scalari): niente `include`, quindi al massimo tre query in più su
 * insiemi di id già noti — mai una query per riga. La composizione finale sta
 * in `money.counterpart.ts`, che è pura.
 */
async function loadCounterparts(
  rows: readonly {
    invoiceId: string | null;
    clientId: string | null;
    paymentId: string | null;
  }[],
): Promise<CounterpartMaps> {
  const paymentIds = [
    ...new Set(rows.map((r) => r.paymentId).filter((id) => id !== null)),
  ];
  const payments = paymentIds.length
    ? await prisma.payment.findMany({
        where: { id: { in: paymentIds } },
        select: { id: true, invoiceId: true, clientId: true },
      })
    : [];
  const paymentsById = new Map(
    payments.map((p) => [p.id, { invoiceId: p.invoiceId, clientId: p.clientId }]),
  );

  // Fatture collegate direttamente + quelle raggiunte tramite il pagamento.
  const invoiceIds = [
    ...new Set(
      [
        ...rows.map((r) => r.invoiceId),
        ...payments.map((p) => p.invoiceId),
      ].filter((id) => id !== null),
    ),
  ];
  const invoices = invoiceIds.length
    ? await prisma.invoice.findMany({
        where: { id: { in: invoiceIds }, deletedAt: null },
        select: {
          id: true,
          number: true,
          clientId: true,
          client: { select: { name: true } },
        },
      })
    : [];
  const invoicesById = new Map(
    invoices.map((i) => [i.id, { number: i.number, clientId: i.clientId }]),
  );
  // Il nome del cliente della fattura arriva già dalla relation.
  const clientNames = new Map(invoices.map((i) => [i.clientId, i.client.name]));

  // Restano i clienti dei movimenti/pagamenti senza fattura risolta.
  const mancanti = [
    ...new Set(
      [...rows.map((r) => r.clientId), ...payments.map((p) => p.clientId)].filter(
        (id): id is string => id !== null && !clientNames.has(id),
      ),
    ),
  ];
  if (mancanti.length) {
    const clients = await prisma.client.findMany({
      where: { id: { in: mancanti } },
      select: { id: true, name: true },
    });
    for (const c of clients) clientNames.set(c.id, c.name);
  }

  return { payments: paymentsById, invoices: invoicesById, clientNames };
}

export async function listMovements(
  query: ListMovementsQuery,
): Promise<PaginatedMovements> {
  const where = buildWhere(query, await personalAccountIds());
  const listSelect = {
    id: true, fromAccountId: true, toAccountId: true,
    amount: true, movementDate: true, reason: true,
    paymentId: true, expenseId: true,
    invoiceId: true, clientId: true,
  } as const;

  const [rows, total] = await Promise.all([
    prisma.moneyMovement.findMany({
      where,
      orderBy: { movementDate: "desc" },
      select: listSelect,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.moneyMovement.count({ where }),
  ]);

  // Al massimo `pageSize` righe: l'arricchimento lavora sulla sola pagina.
  const maps = await loadCounterparts(rows);
  return {
    items: rows.map((r) => ({
      ...r,
      amount: r.amount.toNumber(),
      ...resolveMovementCounterpart(r, maps),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * Entrate (Σ amount dove toAccountId è valorizzato) e uscite (Σ amount dove
 * fromAccountId è valorizzato), sugli stessi filtri di `listMovements`. Un
 * trasferimento tra due conti propri conta in entrambe (stessa logica di
 * `computeBalance`): è il comportamento voluto, non un bug.
 */
export async function sumMovementsTotals(
  query: ListMovementsQuery,
): Promise<MovementsTotals> {
  const where = buildWhere(query, await personalAccountIds());
  const [incoming, outgoing] = await Promise.all([
    prisma.moneyMovement.aggregate({
      where: { ...where, toAccountId: { not: null } },
      _sum: { amount: true },
    }),
    prisma.moneyMovement.aggregate({
      where: { ...where, fromAccountId: { not: null } },
      _sum: { amount: true },
    }),
  ]);
  return {
    income: incoming._sum.amount?.toNumber() ?? 0,
    expense: outgoing._sum.amount?.toNumber() ?? 0,
  };
}

/** Entrate e uscite di un conto in un mese. */
export interface MonthlyFlow {
  /** Primo istante del mese (UTC). */
  month: Date;
  income: number;
  expense: number;
}

/**
 * Filtro SQL condiviso dagli aggregati per conto: stesso perimetro di
 * `buildWhere` (movimento del conto, non cancellato, testo in causale/note)
 * ma espresso in SQL, perché questi aggregati raggruppano per mese e Prisma
 * non sa fare `date_trunc`. I valori passano sempre come parametri. L'azienda è
 * un filtro esplicito: l'estensione di Prisma non vede lo SQL grezzo.
 */
function accountScope(accountId: string, organizationId: string, search?: string) {
  const testo = search
    ? Prisma.sql`AND (COALESCE("reason", '') ILIKE ${`%${search}%`}
                   OR COALESCE("notes", '') ILIKE ${`%${search}%`})`
    : Prisma.empty;
  return Prisma.sql`
    "organizationId" = ${organizationId}
    AND "deletedAt" IS NULL
    AND ("fromAccountId" = ${accountId} OR "toAccountId" = ${accountId})
    ${testo}
  `;
}

/** Entrate/uscite mese per mese nella finestra [from, to). Solo i mesi con movimenti. */
export async function monthlyFlowsForAccount(
  accountId: string,
  from: Date,
  to: Date,
  search?: string,
): Promise<MonthlyFlow[]> {
  const organizationId = await currentOrganizationId();
  const rows = await prisma.$queryRaw<
    { month: Date; income: Prisma.Decimal; expense: Prisma.Decimal }[]
  >(Prisma.sql`
    SELECT date_trunc('month', "movementDate") AS month,
           COALESCE(SUM(CASE WHEN "toAccountId"   = ${accountId} THEN "amount" END), 0) AS income,
           COALESCE(SUM(CASE WHEN "fromAccountId" = ${accountId} THEN "amount" END), 0) AS expense
    FROM "MoneyMovement"
    WHERE ${accountScope(accountId, organizationId, search)}
      AND "movementDate" >= ${from} AND "movementDate" < ${to}
    GROUP BY 1
    ORDER BY 1
  `);
  return rows.map((r) => ({
    month: r.month,
    income: Number(r.income),
    expense: Number(r.expense),
  }));
}

/**
 * Movimento netto del conto prima di una data: è il punto di partenza della
 * linea del saldo nel grafico, che altrimenti ripartirebbe da zero ogni volta
 * che si cambia finestra.
 */
export async function netFlowBefore(
  accountId: string,
  before: Date,
  search?: string,
): Promise<number> {
  const organizationId = await currentOrganizationId();
  const [row] = await prisma.$queryRaw<{ net: Prisma.Decimal }[]>(Prisma.sql`
    SELECT COALESCE(SUM(CASE WHEN "toAccountId"   = ${accountId} THEN "amount" END), 0)
         - COALESCE(SUM(CASE WHEN "fromAccountId" = ${accountId} THEN "amount" END), 0) AS net
    FROM "MoneyMovement"
    WHERE ${accountScope(accountId, organizationId, search)}
      AND "movementDate" < ${before}
  `);
  return Number(row?.net ?? 0);
}
