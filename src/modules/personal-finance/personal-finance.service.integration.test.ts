import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { MoneyAccountType, Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import * as moneyRepo from "@/modules/money/money.repository";
import * as repo from "./personal-finance.repository";
import { createPersonalInvoice, setPersonalInvoiceStatus } from "./personal-finance.service";

/**
 * Integration test (DB reale): l'incasso di una fattura personale e il suo
 * storno (setPersonalInvoiceStatus paid → issued) producono movimenti che
 * riportano i saldi dei conti ESATTAMENTE al valore iniziale — niente derive,
 * e i movimenti storici restano tutti in piedi (collegati da
 * personalInvoiceId), mai aggiornati o cancellati: solo nettati da nuovi
 * movimenti di storno (vedi personal-finance.service `computeReversalPairs`).
 *
 * Serve un vero User (AuditLog.userId ha una FK reale), a differenza del resto
 * del modulo dove userId è "FK libera".
 */

let userId: string | undefined;
let clientId: string | undefined;
let invoiceId: string | undefined;
let accountIds: string[] = [];

afterEach(async () => {
  if (invoiceId) {
    await prisma.moneyMovement.deleteMany({ where: { personalInvoiceId: invoiceId } });
    await prisma.personalInvoice.deleteMany({ where: { id: invoiceId } });
  }
  if (clientId) await prisma.personalClient.deleteMany({ where: { id: clientId } });
  if (accountIds.length) {
    await prisma.moneyAccount.deleteMany({ where: { id: { in: accountIds } } });
  }
  if (userId) {
    await prisma.auditLog.deleteMany({ where: { userId } });
    await platformDb.user.deleteMany({ where: { id: userId } });
  }
  userId = clientId = invoiceId = undefined;
  accountIds = [];
});

describe("setPersonalInvoiceStatus — incasso e storno", () => {
  it("paid poi issued: i saldi di conto principale e conto tasse tornano ai valori iniziali", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest Owner PF",
        email: `zinteg-pf-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
      },
    });
    userId = user.id;
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };

    const main = await moneyRepo.createAccount({
      name: "ZIntegTest Conto Principale PF",
      type: MoneyAccountType.founder_wallet,
      initialBalance: 500,
      isActive: true,
      ownerUserId: user.id,
    });
    const tax = await moneyRepo.createAccount({
      name: "ZIntegTest Conto Tasse PF",
      type: MoneyAccountType.founder_wallet,
      initialBalance: 100,
      isActive: true,
      ownerUserId: user.id,
    });
    accountIds = [main.id, tax.id];
    // L'accantonamento usa lo slot "conto tasse PERSONALE" della membership, non un
    // campo della fattura: va impostato perché il movimento parta.
    await repo.setPersonalAccounts(user.id, {
      personalMainAccountId: main.id,
      personalTaxAccountId: tax.id,
    });

    const client = await repo.createClient(user.id, {
      name: "ZIntegTest Cliente PF",
      vatOrTaxCode: null,
      email: null,
      notes: null,
    });
    clientId = client.id;

    const invoice = await createPersonalInvoice(actor, {
      personalClientId: client.id,
      number: `ZI-${Date.now()}`,
      issueDate: "2026-03-01",
      description: "ZIntegTest prestazione",
      amount: 1000,
      currency: "EUR",
      toAccountId: main.id,
      taxPercent: 20,
    });
    invoiceId = invoice.id;

    await setPersonalInvoiceStatus(actor, invoice.id, { status: "paid", paidAt: "2026-03-10" });

    // Incasso (1000 sul principale) + accantonamento (20% = 200 verso il conto tasse).
    expect((await repo.accountWithBalance(main.id))?.balance).toBe(500 + 1000 - 200);
    expect((await repo.accountWithBalance(tax.id))?.balance).toBe(100 + 200);
    const afterPaid = await moneyRepo.listMovementsByPersonalInvoiceId(invoice.id);
    expect(afterPaid).toHaveLength(2);

    await setPersonalInvoiceStatus(actor, invoice.id, { status: "issued" });

    // Storno: i saldi tornano ESATTAMENTE ai valori iniziali.
    expect((await repo.accountWithBalance(main.id))?.balance).toBe(500);
    expect((await repo.accountWithBalance(tax.id))?.balance).toBe(100);

    // I 2 movimenti originali restano (mai toccati) + 2 di storno collegati
    // dallo stesso personalInvoiceId.
    const afterRevert = await moneyRepo.listMovementsByPersonalInvoiceId(invoice.id);
    expect(afterRevert).toHaveLength(4);
    expect(afterRevert.every((m) => Boolean(m))).toBe(true);
  });

  it("paid con nuova data incasso: saldi invariati, storno + nuovi movimenti", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest Owner PF",
        email: `zinteg-pf-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
      },
    });
    userId = user.id;
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };
    const main = await moneyRepo.createAccount({
      name: "ZIntegTest Conto Principale PF",
      type: MoneyAccountType.founder_wallet,
      initialBalance: 500,
      isActive: true,
      ownerUserId: user.id,
    });
    accountIds = [main.id];
    await repo.setPersonalAccounts(user.id, { personalMainAccountId: main.id });
    const client = await repo.createClient(user.id, {
      name: "ZIntegTest Cliente PF",
      vatOrTaxCode: null,
      email: null,
      notes: null,
    });
    clientId = client.id;
    const invoice = await createPersonalInvoice(actor, {
      personalClientId: client.id,
      number: `ZI-${Date.now()}`,
      issueDate: "2026-03-01",
      description: "ZIntegTest prestazione",
      amount: 1000,
      currency: "EUR",
      toAccountId: main.id,
      taxPercent: 0,
    });
    invoiceId = invoice.id;

    await setPersonalInvoiceStatus(actor, invoice.id, { status: "paid", paidAt: "2026-03-10" });
    await setPersonalInvoiceStatus(actor, invoice.id, { status: "paid", paidAt: "2026-03-20" });

    expect((await repo.accountWithBalance(main.id))?.balance).toBe(500 + 1000);
    // incasso + storno + nuovo incasso
    expect(await moneyRepo.listMovementsByPersonalInvoiceId(invoice.id)).toHaveLength(3);
    expect((await repo.findInvoiceById(user.id, invoice.id))?.paidAt?.toISOString()).toBe(
      "2026-03-20T00:00:00.000Z",
    );
  });
});
