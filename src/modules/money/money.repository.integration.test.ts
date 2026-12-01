import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { platformDb, prisma, transaction } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import * as moneyRepo from "./money.repository";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Integration test del repository soldi su PostgreSQL reale. È il punto in cui
 * le regole di dominio non negoziabili diventano SQL:
 *  - il saldo è *derivato* (initialBalance + Σ entrate − Σ uscite), mai un
 *    campo scritto;
 *  - i movimenti soft-deleted non devono contare da nessuna parte;
 *  - `listAccountsWithBalances()` calcola gli stessi saldi di `computeBalance()`
 *    con una strada diversa (3 query + composizione in memoria invece di 2
 *    aggregate per conto): le due strade non possono divergere.
 * Sono verifiche che gli unit test non possono fare, perché lì Prisma è mockato
 * e le somme le fa il test stesso.
 *
 * Cleanup mirato per id (non deleteMany({})): il DB di sviluppo contiene altri
 * conti e movimenti che non vanno toccati. Per lo stesso motivo ogni query
 * "globale" viene filtrata sugli id creati qui.
 */

let accountIds: string[] = [];
let movementIds: string[] = [];

beforeEach(() => {
  accountIds = [];
  movementIds = [];
});

afterEach(async () => {
  await prisma.moneyMovement.deleteMany({ where: { id: { in: movementIds } } });
  await prisma.moneyAccount.deleteMany({ where: { id: { in: accountIds } } });
});

async function createAccount(
  name: string,
  initialBalance = 0,
  ownerUserId: string | null = null,
) {
  const account = await moneyRepo.createAccount({
    name: `ZIntegTest ${name}`,
    type: "company_account",
    initialBalance,
    isActive: true,
    ownerUserId,
  });
  accountIds.push(account.id);
  return account;
}

async function createMovement(data: {
  fromAccountId?: string | null;
  toAccountId?: string | null;
  clientId?: string | null;
  personalInvoiceId?: string | null;
  amount: number;
  movementDate?: Date;
}) {
  const movement = await moneyRepo.createMovement({
    ...data,
    movementDate: data.movementDate ?? new Date("2026-03-01T10:00:00Z"),
    createdById: "integ-user",
  });
  movementIds.push(movement.id);
  return movement;
}

describe("saldo derivato", () => {
  it("initialBalance + entrate − uscite, con i centesimi esatti", async () => {
    // 0.10 + 0.20 in floating point fa 0.30000000000000004: le somme devono
    // arrivare da Decimal lato DB, non da accumuli in JavaScript.
    const account = await createAccount("Saldo Centesimi", 1000);
    await createMovement({ toAccountId: account.id, amount: 0.1 });
    await createMovement({ toAccountId: account.id, amount: 0.2 });
    await createMovement({ fromAccountId: account.id, amount: 0.05 });

    expect(await moneyRepo.computeBalance(account)).toBe(1000.25);
  });

  it("un conto senza movimenti vale esattamente il suo saldo iniziale", async () => {
    const account = await createAccount("Saldo Vergine", 250.5);
    expect(await moneyRepo.computeBalance(account)).toBe(250.5);
  });

  it("il saldo iniziale può essere negativo (scoperto di conto)", async () => {
    const account = await createAccount("Saldo Negativo", -120);
    await createMovement({ toAccountId: account.id, amount: 20 });
    expect(await moneyRepo.computeBalance(account)).toBe(-100);
  });

  it("un movimento soft-deleted esce dal saldo (i soldi tornano indietro)", async () => {
    const account = await createAccount("Saldo Rettifica", 500);
    const uscita = await createMovement({ fromAccountId: account.id, amount: 200 });
    expect(await moneyRepo.computeBalance(account)).toBe(300);

    await moneyRepo.softDeleteMovement(uscita.id);

    expect(await moneyRepo.computeBalance(account)).toBe(500);
    expect(await moneyRepo.findMovementById(uscita.id)).toBeNull();
  });

  it("un trasferimento sposta il denaro senza crearlo né distruggerlo", async () => {
    const origine = await createAccount("Trasf Origine", 1000);
    const destinazione = await createAccount("Trasf Destinazione", 0);
    await createMovement({
      fromAccountId: origine.id,
      toAccountId: destinazione.id,
      amount: 300,
    });

    const saldoOrigine = await moneyRepo.computeBalance(origine);
    const saldoDestinazione = await moneyRepo.computeBalance(destinazione);
    expect(saldoOrigine).toBe(700);
    expect(saldoDestinazione).toBe(300);
    expect(saldoOrigine + saldoDestinazione).toBe(1000);
  });
});

describe("listAccountsWithBalances", () => {
  it("dà gli stessi saldi di computeBalance su ogni conto (due strade, un risultato)", async () => {
    const primo = await createAccount("Coerenza Primo", 100);
    const secondo = await createAccount("Coerenza Secondo", 40.75);
    const terzo = await createAccount("Coerenza Terzo Vuoto", 12.3);
    await createMovement({ toAccountId: primo.id, amount: 33.33 });
    await createMovement({ fromAccountId: primo.id, toAccountId: secondo.id, amount: 10.5 });
    await createMovement({ fromAccountId: secondo.id, amount: 0.25 });

    const listati = (await moneyRepo.listAccountsWithBalances()).filter((a) =>
      accountIds.includes(a.id),
    );
    expect(listati).toHaveLength(3);

    for (const account of [primo, secondo, terzo]) {
      const dallaLista = listati.find((a) => a.id === account.id);
      expect(dallaLista?.balance).toBe(await moneyRepo.computeBalance(account));
    }
    // ...e i valori attesi, così il test fallisce anche se sbagliano insieme.
    expect(listati.find((a) => a.id === primo.id)?.balance).toBe(122.83);
    expect(listati.find((a) => a.id === secondo.id)?.balance).toBe(51);
    expect(listati.find((a) => a.id === terzo.id)?.balance).toBe(12.3);
  });

  it("un conto disattivato sparisce dalla lista senza alterare i saldi degli altri", async () => {
    const attivo = await createAccount("Lista Attivo", 100);
    const chiuso = await createAccount("Lista Chiuso", 900);
    await createMovement({ fromAccountId: chiuso.id, toAccountId: attivo.id, amount: 50 });

    await moneyRepo.deactivateAccount(chiuso.id);

    const listati = (await moneyRepo.listAccountsWithBalances()).filter((a) =>
      accountIds.includes(a.id),
    );
    expect(listati.map((a) => a.id)).toEqual([attivo.id]);
    // Il movimento resta valido: il saldo del conto superstite non cambia.
    expect(listati[0].balance).toBe(150);
  });

  it("i conti sono ordinati per nome", async () => {
    await createAccount("Zzz Ultimo");
    await createAccount("Aaa Primo");
    const listati = (await moneyRepo.listAccountsWithBalances()).filter((a) =>
      accountIds.includes(a.id),
    );
    expect(listati.map((a) => a.name)).toEqual([
      "ZIntegTest Aaa Primo",
      "ZIntegTest Zzz Ultimo",
    ]);
  });
});

describe("conti personali: invisibili al modulo money aziendale", () => {
  it("findAccountById non trova un conto personale, anche se esiste ed è attivo", async () => {
    const personale = await createAccount("Personale FindById", 50, "integ-owner-1");
    expect(await moneyRepo.findAccountById(personale.id)).toBeNull();
  });

  it("listAccountsWithBalances esclude i conti personali; i saldi aziendali restano giusti", async () => {
    const aziendale = await createAccount("Aziendale Con Personale", 100);
    const personale = await createAccount("Personale Escluso", 0, "integ-owner-2");
    await createMovement({
      fromAccountId: aziendale.id,
      toAccountId: personale.id,
      amount: 30,
    });

    const listati = (await moneyRepo.listAccountsWithBalances()).filter((a) =>
      accountIds.includes(a.id),
    );
    expect(listati.map((a) => a.id)).toEqual([aziendale.id]);
    expect(listati[0].balance).toBe(70);
    // Il movimento condiviso non altera il saldo del conto personale, solo
    // la sua riga non compare più nella lista aziendale.
    expect(await moneyRepo.computeBalance(personale)).toBe(30);
  });
});

describe("conti personali: esclusi dall'elenco movimenti di /soldi", () => {
  it("un movimento tra due conti personali non compare né nella lista né nei totali", async () => {
    const p1 = await createAccount("Personale Mov A", 0, "integ-owner-3");
    const p2 = await createAccount("Personale Mov B", 0, "integ-owner-4");
    await createMovement({ fromAccountId: p1.id, toAccountId: p2.id, amount: 40 });

    // p1/p2 sono conti appena creati: nessun altro movimento del DB li
    // tocca, quindi filtrare su accountId isola il test dal resto del DB.
    const lista = await moneyRepo.listMovements({ page: 1, pageSize: 20, accountId: p1.id });
    expect(lista.total).toBe(0);
    expect(lista.items).toHaveLength(0);

    const totali = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      accountId: p1.id,
    });
    expect(totali).toEqual({ income: 0, expense: 0 });
  });

  it("un movimento con solo lato personale (l'altro esterno) non compare", async () => {
    const personale = await createAccount("Personale Solo Lato", 0, "integ-owner-5");
    await createMovement({ fromAccountId: personale.id, amount: 25 });

    const lista = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: personale.id,
    });
    expect(lista.total).toBe(0);
    expect(lista.items).toHaveLength(0);
  });

  it("un movimento in ENTRATA con solo lato personale (from=null, to=personale) non compare", async () => {
    // È esattamente la forma del movimento di incasso generato dalla finanza
    // personale (CLAUDE.md: i conti personali restano privati a quella pagina).
    const personale = await createAccount("Personale Incasso Solo", 0, "integ-owner-8");
    await createMovement({ toAccountId: personale.id, amount: 60 });

    const lista = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: personale.id,
    });
    expect(lista.total).toBe(0);
    expect(lista.items).toHaveLength(0);
  });

  it("un movimento misto (un lato aziendale, un lato personale) compare normalmente", async () => {
    const aziendale = await createAccount("Aziendale Misto", 100);
    const personale = await createAccount("Personale Misto", 0, "integ-owner-6");
    const misto = await createMovement({
      fromAccountId: aziendale.id,
      toAccountId: personale.id,
      amount: 15,
    });

    const lista = await moneyRepo.listMovements({
      page: 1,
      pageSize: 50,
      accountId: aziendale.id,
    });
    expect(lista.items.map((m) => m.id)).toContain(misto.id);

    // È un trasferimento (from E to valorizzati): come ogni trasferimento
    // conta in entrambe le direzioni sullo stesso filtro (vedi il commento di
    // sumMovementsTotals) — qui non è un bug, è lo stesso comportamento già
    // documentato sopra per due conti aziendali.
    const totali = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 50,
      accountId: aziendale.id,
    });
    expect(totali).toEqual({ income: 15, expense: 15 });
  });
});

describe("conti cancellati", () => {
  it("deactivateAccount marca insieme isActive=false e deletedAt", async () => {
    const account = await createAccount("Da Chiudere", 10);
    const chiuso = await moneyRepo.deactivateAccount(account.id);
    expect(chiuso.isActive).toBe(false);
    expect(chiuso.deletedAt).toBeInstanceOf(Date);
  });

  it("un conto cancellato non è più trovabile né esistente per il service", async () => {
    // `accountExists` è il gate che il service usa per validare i conti di un
    // movimento: se un conto cancellato passasse, si potrebbero registrare
    // movimenti su conti chiusi.
    const account = await createAccount("Chiuso Gate", 10);
    expect(await moneyRepo.accountExists(account.id)).toBe(true);

    await moneyRepo.deactivateAccount(account.id);

    expect(await moneyRepo.accountExists(account.id)).toBe(false);
    expect(await moneyRepo.findAccountById(account.id)).toBeNull();
  });

  it("un conto solo disattivato (senza deletedAt) resta valido come target", async () => {
    // isActive=false è "non proponibile nei nuovi movimenti", non "cancellato":
    // il gate del repository guarda deletedAt, non isActive.
    const account = await createAccount("Solo Inattivo", 10);
    await moneyRepo.updateAccount(account.id, { isActive: false });

    expect(await moneyRepo.accountExists(account.id)).toBe(true);
    expect((await moneyRepo.findAccountById(account.id))?.isActive).toBe(false);
  });

  it("updateAccount non può sovrascrivere il saldo iniziale via campi noti", async () => {
    const account = await createAccount("Rinomina", 777.77);
    const aggiornato = await moneyRepo.updateAccount(account.id, {
      name: "ZIntegTest Rinominato",
    });
    expect(aggiornato.name).toBe("ZIntegTest Rinominato");
    expect(aggiornato.initialBalance).toBe(777.77);
  });
});

describe("listMovements", () => {
  it("il filtro per conto prende sia le uscite sia le entrate di quel conto", async () => {
    const conto = await createAccount("Filtro Conto", 0);
    const altro = await createAccount("Filtro Altro", 0);
    const entrata = await createMovement({ toAccountId: conto.id, amount: 100 });
    const uscita = await createMovement({ fromAccountId: conto.id, amount: 40 });
    const estraneo = await createMovement({ toAccountId: altro.id, amount: 999 });

    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    const ids = res.items.map((m) => m.id);
    expect(res.total).toBe(2);
    expect(ids).toContain(entrata.id);
    expect(ids).toContain(uscita.id);
    expect(ids).not.toContain(estraneo.id);
  });

  it("filtra per cliente", async () => {
    const conto = await createAccount("Filtro Cliente", 0);
    const mio = await createMovement({
      toAccountId: conto.id,
      clientId: "integ-client-1",
      amount: 10,
    });
    await createMovement({
      toAccountId: conto.id,
      clientId: "integ-client-2",
      amount: 20,
    });

    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      clientId: "integ-client-1",
    });
    expect(res.total).toBe(1);
    expect(res.items[0].id).toBe(mio.id);
  });

  it("ordina per data decrescente e pagina mantenendo il totale complessivo", async () => {
    const conto = await createAccount("Paginazione", 0);
    const vecchio = await createMovement({
      toAccountId: conto.id,
      amount: 1,
      movementDate: new Date("2026-01-01T00:00:00Z"),
    });
    const medio = await createMovement({
      toAccountId: conto.id,
      amount: 2,
      movementDate: new Date("2026-02-01T00:00:00Z"),
    });
    const recente = await createMovement({
      toAccountId: conto.id,
      amount: 3,
      movementDate: new Date("2026-03-01T00:00:00Z"),
    });

    const page1 = await moneyRepo.listMovements({
      page: 1,
      pageSize: 2,
      accountId: conto.id,
    });
    expect(page1.total).toBe(3);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);
    expect(page1.items.map((m) => m.id)).toEqual([recente.id, medio.id]);

    const page2 = await moneyRepo.listMovements({
      page: 2,
      pageSize: 2,
      accountId: conto.id,
    });
    expect(page2.items.map((m) => m.id)).toEqual([vecchio.id]);
  });

  it("i movimenti cancellati spariscono dagli elementi e dal totale", async () => {
    const conto = await createAccount("Cancellati Lista", 0);
    const vivo = await createMovement({ toAccountId: conto.id, amount: 10 });
    const morto = await createMovement({ toAccountId: conto.id, amount: 20 });
    await moneyRepo.softDeleteMovement(morto.id);

    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    expect(res.total).toBe(1);
    expect(res.items.map((m) => m.id)).toEqual([vivo.id]);
  });

  it("gli importi tornano come numeri, non come Decimal", async () => {
    const conto = await createAccount("Mapping Importi", 0);
    await createMovement({ toAccountId: conto.id, amount: 12.34 });
    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    expect(res.items[0].amount).toBe(12.34);
    expect(typeof res.items[0].amount).toBe("number");
  });
});

describe("sumMovementsTotals", () => {
  it("separa entrate e uscite sugli stessi filtri della lista", async () => {
    const conto = await createAccount("Totali", 0);
    await createMovement({ toAccountId: conto.id, amount: 100.5 });
    await createMovement({ toAccountId: conto.id, amount: 9.5 });
    await createMovement({ fromAccountId: conto.id, amount: 30 });

    const totals = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    expect(totals).toEqual({ income: 110, expense: 30 });
  });

  it("un trasferimento tra due conti conta sia in entrata sia in uscita (comportamento voluto)", async () => {
    const origine = await createAccount("Totali Trasf A", 0);
    const destinazione = await createAccount("Totali Trasf B", 0);
    await createMovement({
      fromAccountId: origine.id,
      toAccountId: destinazione.id,
      clientId: "integ-client-trasf",
      amount: 250,
    });

    const totals = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      clientId: "integ-client-trasf",
    });
    expect(totals).toEqual({ income: 250, expense: 250 });
  });

  it("nessun movimento → zeri, non null", async () => {
    const conto = await createAccount("Totali Vuoti", 0);
    const totals = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    expect(totals).toEqual({ income: 0, expense: 0 });
  });

  it("i movimenti cancellati non entrano nei totali", async () => {
    const conto = await createAccount("Totali Cancellati", 0);
    await createMovement({ toAccountId: conto.id, amount: 10 });
    const annullato = await createMovement({ fromAccountId: conto.id, amount: 999 });
    await moneyRepo.softDeleteMovement(annullato.id);

    const totals = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
    });
    expect(totals).toEqual({ income: 10, expense: 0 });
  });
});

describe("atomicità con l'audit log", () => {
  it("se la transazione fallisce, il movimento non resta a metà", async () => {
    // Regola non negoziabile: ogni operazione sui soldi produce un AuditLog
    // nella stessa transazione. Se l'audit fallisce, il movimento non deve
    // sopravvivere — altrimenti il saldo derivato cambierebbe senza traccia.
    const conto = await createAccount("Atomicita", 100);
    let idTentato = "";

    await expect(
      transaction(async (tx) => {
        const movimento = await moneyRepo.createMovement(
          {
            fromAccountId: conto.id,
            amount: 50,
            movementDate: new Date("2026-03-02T10:00:00Z"),
            createdById: "integ-user",
          },
          tx,
        );
        idTentato = movimento.id;
        throw new Error("audit non scrivibile");
      }),
    ).rejects.toThrow("audit non scrivibile");

    expect(await moneyRepo.findMovementById(idTentato)).toBeNull();
    expect(await moneyRepo.computeBalance(conto)).toBe(100);
  });

  it("transazione andata a buon fine: il movimento c'è e il saldo lo riflette", async () => {
    const conto = await createAccount("Atomicita Ok", 100);
    const movimento = await transaction(async (tx) => {
      const creato = await moneyRepo.createMovement(
        {
          fromAccountId: conto.id,
          amount: 50,
          movementDate: new Date("2026-03-02T10:00:00Z"),
          createdById: "integ-user",
        },
        tx,
      );
      // Nel service qui accanto verrebbe scritto l'AuditLog: il punto del test
      // è che entrambe le scritture stanno o cadono insieme.
      expect(await moneyRepo.findMovementById(creato.id, tx)).not.toBeNull();
      return creato;
    });
    movementIds.push(movimento.id);

    expect(await moneyRepo.findMovementById(movimento.id)).not.toBeNull();
    expect(await moneyRepo.computeBalance(conto)).toBe(50);
  });
});

describe("ricerca nei movimenti", () => {
  it("cerca in causale e note, senza distinzione di maiuscole", async () => {
    const conto = await createAccount("Ricerca", 0);
    const affitto = await createMovement({ fromAccountId: conto.id, amount: 500 });
    await prisma.moneyMovement.update({
      where: { id: affitto.id },
      data: { reason: "Affitto ufficio" },
    });
    const nota = await createMovement({ fromAccountId: conto.id, amount: 90 });
    await prisma.moneyMovement.update({
      where: { id: nota.id },
      data: { reason: "Varie", notes: "quota AFFITTO parcheggio" },
    });
    await createMovement({ fromAccountId: conto.id, amount: 10 });

    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
      search: "affitto",
    });
    expect(res.total).toBe(2);
    expect(res.items.map((m) => m.id).sort()).toEqual([affitto.id, nota.id].sort());
  });

  it("la ricerca non fa evadere i movimenti dal conto filtrato", async () => {
    // Conto e testo sono due OR distinti: scritti sullo stesso campo, il
    // secondo cancellerebbe il primo e si vedrebbero i movimenti di tutti.
    const mio = await createAccount("Ricerca Mio", 0);
    const altro = await createAccount("Ricerca Altro", 0);
    const suo = await createMovement({ toAccountId: altro.id, amount: 70 });
    await prisma.moneyMovement.update({
      where: { id: suo.id },
      data: { reason: "Consulenza" },
    });
    const mioMov = await createMovement({ toAccountId: mio.id, amount: 30 });
    await prisma.moneyMovement.update({
      where: { id: mioMov.id },
      data: { reason: "Consulenza" },
    });

    const res = await moneyRepo.listMovements({
      page: 1,
      pageSize: 20,
      accountId: mio.id,
      search: "consulenza",
    });
    expect(res.items.map((m) => m.id)).toEqual([mioMov.id]);
  });

  it("i totali rispettano la ricerca", async () => {
    const conto = await createAccount("Totali Ricerca", 0);
    const dentro = await createMovement({ toAccountId: conto.id, amount: 200 });
    await prisma.moneyMovement.update({
      where: { id: dentro.id },
      data: { reason: "Rimborso spese" },
    });
    await createMovement({ toAccountId: conto.id, amount: 999 });

    const totals = await moneyRepo.sumMovementsTotals({
      page: 1,
      pageSize: 20,
      accountId: conto.id,
      search: "rimborso",
    });
    expect(totals).toEqual({ income: 200, expense: 0 });
  });
});

describe("aggregati mensili per conto", () => {
  const meseUtc = (offset: number) => {
    const oggi = new Date();
    return new Date(Date.UTC(oggi.getUTCFullYear(), oggi.getUTCMonth() + offset, 15));
  };
  const inizioMese = (offset: number) => {
    const oggi = new Date();
    return new Date(Date.UTC(oggi.getUTCFullYear(), oggi.getUTCMonth() + offset, 1));
  };

  it("raggruppa entrate e uscite per mese, tenendo separate le due direzioni", async () => {
    const conto = await createAccount("Mensile", 0);
    await createMovement({ toAccountId: conto.id, amount: 100, movementDate: meseUtc(-1) });
    await createMovement({ toAccountId: conto.id, amount: 50.5, movementDate: meseUtc(-1) });
    await createMovement({ fromAccountId: conto.id, amount: 30, movementDate: meseUtc(-1) });
    await createMovement({ toAccountId: conto.id, amount: 7, movementDate: meseUtc(0) });

    const flussi = await moneyRepo.monthlyFlowsForAccount(
      conto.id,
      inizioMese(-2),
      inizioMese(1),
    );
    expect(flussi).toHaveLength(2);
    expect(flussi[0]).toMatchObject({ income: 150.5, expense: 30 });
    expect(flussi[1]).toMatchObject({ income: 7, expense: 0 });
    // Ordine cronologico: il grafico li disegna così come arrivano.
    expect(flussi[0].month.getTime()).toBeLessThan(flussi[1].month.getTime());
  });

  it("un trasferimento fra due conti conta come uscita per l'origine e entrata per la destinazione", async () => {
    const origine = await createAccount("Mensile Origine", 0);
    const destinazione = await createAccount("Mensile Destinazione", 0);
    await createMovement({
      fromAccountId: origine.id,
      toAccountId: destinazione.id,
      amount: 250,
      movementDate: meseUtc(0),
    });

    const [uscita] = await moneyRepo.monthlyFlowsForAccount(origine.id, inizioMese(-1), inizioMese(1));
    const [entrata] = await moneyRepo.monthlyFlowsForAccount(destinazione.id, inizioMese(-1), inizioMese(1));
    expect(uscita).toMatchObject({ income: 0, expense: 250 });
    expect(entrata).toMatchObject({ income: 250, expense: 0 });
  });

  it("i movimenti cancellati e quelli fuori finestra restano fuori", async () => {
    const conto = await createAccount("Mensile Esclusi", 0);
    const cancellato = await createMovement({
      toAccountId: conto.id,
      amount: 999,
      movementDate: meseUtc(0),
    });
    await moneyRepo.softDeleteMovement(cancellato.id);
    await createMovement({ toAccountId: conto.id, amount: 500, movementDate: meseUtc(-6) });

    const flussi = await moneyRepo.monthlyFlowsForAccount(
      conto.id,
      inizioMese(-1),
      inizioMese(1),
    );
    expect(flussi).toEqual([]);
  });

  it("la ricerca filtra anche l'aggregato mensile", async () => {
    const conto = await createAccount("Mensile Ricerca", 0);
    const mirato = await createMovement({
      toAccountId: conto.id,
      amount: 300,
      movementDate: meseUtc(0),
    });
    await prisma.moneyMovement.update({
      where: { id: mirato.id },
      data: { reason: "Saldo fattura" },
    });
    await createMovement({ toAccountId: conto.id, amount: 111, movementDate: meseUtc(0) });

    const flussi = await moneyRepo.monthlyFlowsForAccount(
      conto.id,
      inizioMese(-1),
      inizioMese(1),
      "fattura",
    );
    expect(flussi).toHaveLength(1);
    expect(flussi[0].income).toBe(300);
  });

  it("netFlowBefore dà il netto prima della finestra, punto di partenza della linea del saldo", async () => {
    const conto = await createAccount("Pregresso", 0);
    await createMovement({ toAccountId: conto.id, amount: 400, movementDate: meseUtc(-6) });
    await createMovement({ fromAccountId: conto.id, amount: 150, movementDate: meseUtc(-5) });
    await createMovement({ toAccountId: conto.id, amount: 999, movementDate: meseUtc(0) });

    expect(await moneyRepo.netFlowBefore(conto.id, inizioMese(-1))).toBe(250);
  });

  it("senza storia pregressa il netto è 0, non null", async () => {
    const conto = await createAccount("Pregresso Vuoto", 0);
    expect(await moneyRepo.netFlowBefore(conto.id, inizioMese(-1))).toBe(0);
  });
});

describe("listMovementsByPersonalInvoiceId", () => {
  it("ritorna solo i movimenti collegati a QUELLA fattura, non cancellati", async () => {
    const conto = await createAccount("Personale Storno", 0, "integ-owner-9");
    const altro = await createAccount("Personale Altra Fattura", 0, "integ-owner-9");
    const mio = await createMovement({
      toAccountId: conto.id,
      amount: 1000,
      personalInvoiceId: "pi-integ-1",
    });
    await createMovement({
      toAccountId: altro.id,
      amount: 500,
      personalInvoiceId: "pi-integ-2",
    });
    const cancellato = await createMovement({
      toAccountId: conto.id,
      amount: 77,
      personalInvoiceId: "pi-integ-1",
    });
    await moneyRepo.softDeleteMovement(cancellato.id);

    const rows = await moneyRepo.listMovementsByPersonalInvoiceId("pi-integ-1");
    expect(rows).toEqual([
      expect.objectContaining({ fromAccountId: null, toAccountId: conto.id, amount: 1000 }),
    ]);
    expect(rows.map((r) => r.amount)).toEqual([mio.amount]);
  });
});

describe("aggregati SQL grezzi per azienda", () => {
  it("monthlyFlowsForAccount e netFlowBefore dentro un'altra azienda non vedono i movimenti del conto", async () => {
    const [a, b] = [
      await createTestOrganization({ data: { name: "ZIntegTest Soldi A" } }),
      await createTestOrganization({ data: { name: "ZIntegTest Soldi B" } }),
    ];
    const conto = await platformDb.moneyAccount.create({
      data: { organizationId: a.id, name: "ZIntegTest conto A", type: "company_account" },
    });
    const movimento = await platformDb.moneyMovement.create({
      data: {
        organizationId: a.id,
        toAccountId: conto.id,
        amount: 250,
        movementDate: new Date("2001-05-10T10:00:00Z"),
      },
    });
    const da = new Date("2001-01-01T00:00:00Z");
    const a2 = new Date("2002-01-01T00:00:00Z");
    try {
      // Controllo: nell'azienda del conto i flussi ci sono.
      const inA = await withOrganization(a.id, async () => ({
        flussi: await moneyRepo.monthlyFlowsForAccount(conto.id, da, a2),
        netto: await moneyRepo.netFlowBefore(conto.id, a2),
      }));
      expect(inA.flussi.map((f) => f.income)).toEqual([250]);
      expect(inA.netto).toBe(250);

      const inB = await withOrganization(b.id, async () => ({
        flussi: await moneyRepo.monthlyFlowsForAccount(conto.id, da, a2),
        netto: await moneyRepo.netFlowBefore(conto.id, a2),
      }));
      expect(inB.flussi).toEqual([]);
      expect(inB.netto).toBe(0);
    } finally {
      await platformDb.moneyMovement.deleteMany({ where: { id: movimento.id } });
      await platformDb.moneyAccount.deleteMany({ where: { id: conto.id } });
      await deleteTestOrganizations({ where: { id: { in: [a.id, b.id] } } });
    }
  });
});
