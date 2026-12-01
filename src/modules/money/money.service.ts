import { prisma, type DbClient, transaction } from "@/lib/db";
import { formatMoney, roundMoney } from "@/lib/money";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import { recordTimelineEvent } from "@/modules/timeline/timeline.service";
import * as moneyRepo from "./money.repository";
import { canManageMoney } from "./money.permissions";
import {
  createAccountSchema,
  createMovementSchema,
  listMovementsQuerySchema,
  updateAccountSchema,
} from "./money.schema";
import type {
  AutoMovementInput,
  MoneyAccountData,
  MoneyAccountWithBalance,
  MoneyMovementData,
  MovementsTotals,
  PaginatedMovements,
} from "./money.types";

// --- Conti ---

/**
 * True se `id` è un conto AZIENDALE attivo-o-no ma non cancellato (stesso
 * perimetro di `findAccountById`, che ora esclude i personali). Non lancia:
 * serve ai punti dove un conto personale va trattato come "nessun conto",
 * non come errore (es. il fallback `defaultMoneyAccountId` di un incasso).
 */
export async function isCompanyAccount(id: string): Promise<boolean> {
  return (await moneyRepo.findAccountById(id)) !== null;
}

/**
 * Guardia riusata da chi, fuori dalla finanza personale, lascia scegliere un
 * conto a un caller esterno (manuale da /soldi, incassi, spese): un conto
 * personale passato lì è trattato come inesistente, non come "conto sbagliato
 * ma esistente" — altrimenti si rivelerebbe che un id appartiene a un conto
 * personale di qualcun altro.
 */
export async function assertCompanyAccount(id: string): Promise<void> {
  if (!(await isCompanyAccount(id))) {
    throw new NotFoundError("Conto non trovato");
  }
}

export async function listAccounts(
  actor: AuthUser,
): Promise<MoneyAccountWithBalance[]> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  return moneyRepo.listAccountsWithBalances();
}

export async function getAccount(
  actor: AuthUser,
  id: string,
): Promise<MoneyAccountWithBalance> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const account = await moneyRepo.findAccountById(id);
  if (!account) throw new NotFoundError("Conto non trovato");
  return { ...account, balance: await moneyRepo.computeBalance(account) };
}

export async function createAccount(
  actor: AuthUser,
  input: unknown,
): Promise<MoneyAccountData> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const data = createAccountSchema.parse(input);
  const account = await moneyRepo.createAccount(data);
  await writeAuditLog({
    userId: actor.id,
    action: "money_account.created",
    entityType: "MoneyAccount",
    entityId: account.id,
    after: account,
  });
  return account;
}

export async function updateAccount(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<MoneyAccountData> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const before = await moneyRepo.findAccountById(id);
  if (!before) throw new NotFoundError("Conto non trovato");
  const data = updateAccountSchema.parse(input);
  const after = await moneyRepo.updateAccount(id, data);
  await writeAuditLog({
    userId: actor.id,
    action: "money_account.updated",
    entityType: "MoneyAccount",
    entityId: id,
    before,
    after,
  });
  return after;
}

export async function deactivateAccount(
  actor: AuthUser,
  id: string,
): Promise<MoneyAccountData> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const before = await moneyRepo.findAccountById(id);
  if (!before) throw new NotFoundError("Conto non trovato");
  const after = await moneyRepo.deactivateAccount(id);
  await writeAuditLog({
    userId: actor.id,
    action: "money_account.updated",
    entityType: "MoneyAccount",
    entityId: id,
    before,
    after,
  });
  return after;
}

// --- Movimenti ---

async function persistMovement(
  actor: AuthUser,
  data: {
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
  },
  db: DbClient = prisma,
): Promise<MoneyMovementData> {
  // Regole critiche (ridondanti rispetto allo schema per i movimenti automatici).
  if (data.amount <= 0) throw new ValidationError("L'importo deve essere > 0");
  if (!data.fromAccountId && !data.toAccountId) {
    throw new ValidationError("Almeno un conto (from o to) è richiesto");
  }
  if (data.fromAccountId && data.fromAccountId === data.toAccountId) {
    throw new ValidationError("I conti from e to non possono coincidere");
  }
  if (data.fromAccountId && !(await moneyRepo.accountExists(data.fromAccountId, db))) {
    throw new NotFoundError("Conto di origine non trovato");
  }
  if (data.toAccountId && !(await moneyRepo.accountExists(data.toAccountId, db))) {
    throw new NotFoundError("Conto di destinazione non trovato");
  }

  // Scrittura del movimento + audit nella stessa transazione (regola money in
  // CLAUDE.md: ogni create/delete movimento produce sempre un AuditLog). Se il
  // chiamante gira già dentro una `prisma.$transaction` (es. handleReceived/
  // handlePaid) riusiamo il suo client `tx` — Prisma vieta di annidare
  // `$transaction`. Se invece siamo chiamati standalone (client di default)
  // ne apriamo una apposta, così movimento e audit sono atomici anche qui.
  const write = async (tx: DbClient): Promise<MoneyMovementData> => {
    const movement = await moneyRepo.createMovement(
      {
        ...data,
        createdById: actor.id,
      },
      tx,
    );
    await recordAudit(
      {
        userId: actor.id,
        action: "money_movement.created",
        entityType: "MoneyMovement",
        entityId: movement.id,
        after: movement,
      },
      tx,
    );
    return movement;
  };

  return db === prisma ? transaction((tx) => write(tx)) : write(db);
}

export async function createMovement(
  actor: AuthUser,
  input: unknown,
): Promise<MoneyMovementData> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const data = createMovementSchema.parse(input);
  // Movimento manuale da /soldi: entrambi i lati, se presenti, devono essere
  // conti aziendali (i personali si muovono solo dalla finanza personale).
  if (data.fromAccountId) await assertCompanyAccount(data.fromAccountId);
  if (data.toAccountId) await assertCompanyAccount(data.toAccountId);
  const movement = await persistMovement(actor, {
    ...data,
    movementDate: data.movementDate ?? new Date(),
  });
  // Solo i movimenti manuali: quelli automatici da incassi/spese hanno già il
  // proprio evento timeline (payment_received) ed eviterebbero duplicati.
  if (movement.clientId) {
    await recordTimelineEvent({
      entityType: "MoneyMovement",
      entityId: movement.id,
      clientId: movement.clientId,
      type: "money_movement_created",
      title: `Movimento ${formatMoney(movement.amount)}`,
      description: movement.reason,
      occurredAt: movement.movementDate,
      createdById: actor.id,
    });
  }
  return movement;
}

/**
 * Crea un movimento automatico (da pagamento ricevuto o spesa pagata).
 * Il chiamante (payments/expenses) ha già verificato i permessi.
 */
export async function createAutoMovement(
  actor: AuthUser,
  input: AutoMovementInput,
  db: DbClient = prisma,
): Promise<MoneyMovementData> {
  return persistMovement(
    actor,
    {
      fromAccountId: input.fromAccountId ?? null,
      toAccountId: input.toAccountId ?? null,
      clientId: input.clientId ?? null,
      projectId: input.projectId ?? null,
      invoiceId: input.invoiceId ?? null,
      paymentId: input.paymentId ?? null,
      expenseId: input.expenseId ?? null,
      personalInvoiceId: input.personalInvoiceId ?? null,
      amount: input.amount,
      movementDate: input.movementDate ?? new Date(),
      reason: input.reason ?? null,
    },
    db,
  );
}

export async function getMovement(
  actor: AuthUser,
  id: string,
): Promise<MoneyMovementData | null> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  return moneyRepo.findMovementById(id);
}

/**
 * Lettura di un movimento senza controllare i permessi: come
 * `createAutoMovement`/`removeMovement` serve a chi sta già gestendo
 * l'incasso o la spesa da cui il movimento discende (permesso verificato dal
 * chiamante) e deve poterlo rileggere anche senza il modulo soldi.
 */
export async function readMovement(
  id: string,
  db: DbClient = prisma,
): Promise<MoneyMovementData | null> {
  return moneyRepo.findMovementById(id, db);
}

export async function deleteMovement(
  actor: AuthUser,
  id: string,
  db: DbClient = prisma,
): Promise<MoneyMovementData> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  return removeMovement(actor, id, db);
}

/**
 * Cancella (soft delete + audit) un movimento senza controllare i permessi:
 * il chiamante li ha già verificati. Riusa il client tx del chiamante se già
 * dentro una transazione, altrimenti ne apre una propria — cancellazione e
 * audit devono essere atomici (stessa logica di persistMovement).
 *
 * È la variante «automatica» di `deleteMovement`, come `createAutoMovement`
 * lo è di `createMovement`: la usano incassi e spese (archiviazione e
 * sostituzione del movimento al cambio d'importo), dove il permesso che conta
 * è quello sull'entità, non sul modulo soldi.
 */
export async function removeMovement(
  actor: AuthUser,
  id: string,
  db: DbClient = prisma,
): Promise<MoneyMovementData> {
  const existing = await moneyRepo.findMovementById(id, db);
  if (!existing) throw new NotFoundError("Movimento non trovato");

  const write = async (tx: DbClient): Promise<MoneyMovementData> => {
    const deleted = await moneyRepo.softDeleteMovement(id, tx);
    await recordAudit(
      {
        userId: actor.id,
        action: "money_movement.deleted",
        entityType: "MoneyMovement",
        entityId: id,
        before: existing,
      },
      tx,
    );
    return deleted;
  };

  return db === prisma ? transaction((tx) => write(tx)) : write(db);
}

/**
 * Cancella tutti i movimenti attivi generati da una spesa o da un incasso
 * (`expenseId`/`paymentId`, più `movementId` se è l'aggancio diretto
 * dell'entità e per qualche motivo non porta il link). Ritorna gli id rimossi.
 *
 * Come `createAutoMovement`, NON controlla `canManageMoney`: il movimento è
 * una conseguenza della spesa/dell'incasso, quindi chi può archiviare
 * l'entità (permesso già verificato dal chiamante, `expenses`/`payments`
 * manage) deve poterne togliere anche i movimenti, pure se non ha il modulo
 * soldi. I livelli per modulo sono assegnabili per utente, quindi i permessi
 * non sono equivalenti.
 */
export async function deleteLinkedMovements(
  actor: AuthUser,
  link: { expenseId: string } | { paymentId: string },
  extra: { movementId?: string | null } = {},
  db: DbClient = prisma,
): Promise<string[]> {
  const ids = new Set(
    (await moneyRepo.listActiveMovementsByLink(link, db)).map((m) => m.id),
  );
  if (extra.movementId && !ids.has(extra.movementId)) {
    if (await moneyRepo.findMovementById(extra.movementId, db)) {
      ids.add(extra.movementId);
    }
  }
  for (const id of ids) await removeMovement(actor, id, db);
  return [...ids];
}

/**
 * Movimenti attivi agganciati a un incasso o a una spesa, senza controllare i
 * permessi (come `readMovement`): servono a chi sta già gestendo l'entità, per
 * rielaborarli quando ne cambia l'importo.
 */
export async function listLinkedMovements(
  link: { expenseId: string } | { paymentId: string },
  db: DbClient = prisma,
): Promise<MoneyMovementData[]> {
  return moneyRepo.listActiveMovementsByLink(link, db);
}

export async function listMovements(
  actor: AuthUser,
  query: unknown,
): Promise<PaginatedMovements> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  return moneyRepo.listMovements(listMovementsQuerySchema.parse(query ?? {}));
}

export async function getMovementsTotals(
  actor: AuthUser,
  query: unknown,
): Promise<MovementsTotals> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  return moneyRepo.sumMovementsTotals(listMovementsQuerySchema.parse(query ?? {}));
}

// --- Estratto conto (modal del singolo conto) ---

/** Finestra del grafico: un anno di storia è abbastanza per leggere un trend. */
const STATEMENT_MONTHS = 12;

export interface StatementMonth {
  /** Primo giorno del mese in ISO, serializzabile verso il client. */
  month: string;
  income: number;
  expense: number;
  /** Saldo del conto alla fine del mese (progressivo). */
  balance: number;
}

export interface AccountStatement {
  account: MoneyAccountWithBalance;
  totals: MovementsTotals;
  /** Un elemento per mese della finestra, anche per i mesi senza movimenti. */
  monthly: StatementMonth[];
  movements: PaginatedMovements;
}

/** Primo istante (UTC) del mese di `date`, spostato di `offset` mesi. */
function monthStart(date: Date, offset = 0): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1),
  );
}

/**
 * Tutto ciò che serve al modal di un conto: anagrafica e saldo, totali,
 * andamento mensile e pagina di movimenti — in un'unica chiamata, così il
 * modal apre con un solo giro di rete.
 *
 * Il filtro di ricerca vale per *tutto*, non solo per l'elenco: cercando
 * "affitto" i totali e il grafico raccontano l'affitto. Un grafico che ignora
 * la ricerca accanto a un elenco che la rispetta si legge male.
 */
export async function getAccountStatement(
  actor: AuthUser,
  accountId: string,
  query: unknown,
): Promise<AccountStatement> {
  requirePermission(canManageMoney(actor), "Solo owner/admin");
  const account = await moneyRepo.findAccountById(accountId);
  if (!account) throw new NotFoundError("Conto non trovato");

  const parsed = listMovementsQuerySchema.parse(query ?? {});
  // L'id del conto lo decide la rotta, non la query string.
  const scoped = { ...parsed, accountId };
  const search = scoped.search;

  const now = new Date();
  const from = monthStart(now, -(STATEMENT_MONTHS - 1));
  const to = monthStart(now, 1);

  const [balance, totals, movements, flows, before] = await Promise.all([
    moneyRepo.computeBalance(account),
    moneyRepo.sumMovementsTotals(scoped),
    moneyRepo.listMovements(scoped),
    moneyRepo.monthlyFlowsForAccount(accountId, from, to, search),
    moneyRepo.netFlowBefore(accountId, from, search),
  ]);

  const perMonth = new Map(
    flows.map((f) => [f.month.toISOString().slice(0, 7), f]),
  );
  // Il saldo parte da com'era prima della finestra, altrimenti la linea
  // ripartirebbe da zero e il grafico racconterebbe un conto che non esiste.
  let running = account.initialBalance + before;
  const monthly: StatementMonth[] = [];
  for (let i = 0; i < STATEMENT_MONTHS; i++) {
    const month = monthStart(from, i);
    const flow = perMonth.get(month.toISOString().slice(0, 7));
    const income = flow?.income ?? 0;
    const expense = flow?.expense ?? 0;
    running = roundMoney(running + income - expense);
    monthly.push({ month: month.toISOString(), income, expense, balance: running });
  }

  return { account: { ...account, balance }, totals, monthly, movements };
}
