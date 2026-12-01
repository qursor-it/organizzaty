import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { QuoteStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import * as quoteRepo from "./quote.repository";
import { listQuotesQuerySchema } from "./quote.schema";
import type {
  ComputedQuote,
  ComputedQuoteLine,
  QuoteDocumentSnapshot,
} from "./quote.types";

/**
 * Integration test: verifica che Quote.list() usi la relazione Prisma reale
 * verso Client (sort=client, search per nome cliente) invece delle vecchie
 * listSortedByClient()/searchOr() con round-trip preliminari.
 *
 * Il cleanup cancella solo le righe create da questo test (per id), non
 * l'intera tabella: il DB di sviluppo può avere altri dati collegati (es.
 * Project -> Client) che una deleteMany({}) romperebbe.
 */

let clientIds: string[] = [];
let quoteIds: string[] = [];

beforeEach(() => {
  clientIds = [];
  quoteIds = [];
});

afterEach(async () => {
  await prisma.quote.deleteMany({ where: { id: { in: quoteIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function createClient(name: string) {
  const c = await prisma.client.create({ data: { name } });
  clientIds.push(c.id);
  return c;
}

async function createQuote(
  clientId: string,
  number: string,
  over: { status?: QuoteStatus; totalAmount?: number; title?: string } = {},
) {
  const q = await prisma.quote.create({
    data: {
      clientId,
      issuedByUserId: "test-user",
      number,
      issuerTaxRegime: "ordinario",
      ...over,
    },
  });
  quoteIds.push(q.id);
  return q;
}

function computed(over: Partial<ComputedQuote> = {}): ComputedQuote {
  return {
    subtotalAmount: 100,
    discountAmount: 0,
    issuerTaxRegime: "ordinario",
    contributoPrevidenzialeRate: 0,
    contributoPrevidenzialeAmount: 0,
    taxRate: 22,
    taxAmount: 22,
    marcaDaBolloApplied: false,
    marcaDaBolloAmount: 0,
    totalAmount: 122,
    lines: [
      {
        position: 0,
        title: "Sviluppo",
        description: null,
        quantity: 1,
        unitPrice: 100,
        taxRate: 22,
        discountAmount: 0,
        lineTotal: 100,
      },
    ],
    ...over,
  };
}

function line(
  title: string,
  position: number,
  over: Partial<ComputedQuoteLine> = {},
): ComputedQuoteLine {
  return {
    position,
    title,
    description: null,
    quantity: 1,
    unitPrice: 100,
    taxRate: 22,
    discountAmount: 0,
    lineTotal: 100,
    ...over,
  };
}

describe("quote.repository list()", () => {
  it("sort=client asc ordina per nome cliente e pagina correttamente", async () => {
    // Marker unico nel nome cliente + `search` per isolare la query dalle
    // altre fatture/clienti eventualmente già presenti nel DB condiviso.
    const alpha = await createClient("ZIntegTest Alpha SRL");
    const zeta = await createClient("ZIntegTest Zeta SRL");
    await createQuote(zeta.id, "PRV-001");
    await createQuote(alpha.id, "PRV-002");
    await createQuote(alpha.id, "PRV-003");

    const page1 = await quoteRepo.list({
      page: 1,
      pageSize: 2,
      sort: "client",
      dir: "asc",
      search: "ZIntegTest",
    });
    expect(page1.total).toBe(3);
    expect(page1.items).toHaveLength(2);
    expect(page1.items.every((q) => q.clientId === alpha.id)).toBe(true);

    const page2 = await quoteRepo.list({
      page: 2,
      pageSize: 2,
      sort: "client",
      dir: "asc",
      search: "ZIntegTest",
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].clientId).toBe(zeta.id);
  });

  it("search per numero preventivo", async () => {
    const client = await createClient("ZIntegTest Cliente Ricerca");
    await createQuote(client.id, "ZIntegTest-SPECIALE-1");
    await createQuote(client.id, "ZIntegTest-ALTRO-1");

    const res = await quoteRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest-SPECIALE" });
    expect(res.total).toBe(1);
    expect(res.items[0].number).toBe("ZIntegTest-SPECIALE-1");
  });

  it("search per nome cliente", async () => {
    const rossi = await createClient("ZIntegTest Rossi Consulting");
    const bianchi = await createClient("ZIntegTest Bianchi SRL");
    await createQuote(rossi.id, "PRV-100");
    await createQuote(bianchi.id, "PRV-101");

    const res = await quoteRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest Rossi" });
    expect(res.total).toBe(1);
    expect(res.items[0].clientId).toBe(rossi.id);
  });
});

describe("quote.repository replaceLinesAndUpdate() — concorrenza ottimistica", () => {
  it("token corretto: aggiorna testata e sostituisce le righe", async () => {
    const client = await createClient("ZIntegTest Locking SRL");
    const created = await createQuote(client.id, "ZIntegTest-LOCK-1");

    const updated = await quoteRepo.replaceLinesAndUpdate(
      created.id,
      computed({ lines: computed().lines.map((l) => ({ ...l, title: "Riga aggiornata" })) }),
      "test-user",
      created.updatedAt,
    );

    expect(updated.lines).toHaveLength(1);
    expect(updated.lines[0].title).toBe("Riga aggiornata");
    expect(updated.totalAmount).toBe(122);
  });

  it("token ormai vecchio (secondo update concorrente): ConflictError, righe invariate", async () => {
    const client = await createClient("ZIntegTest Locking Conflict SRL");
    const created = await createQuote(client.id, "ZIntegTest-LOCK-2");

    // Primo update: legittimo, avanza updatedAt.
    const firstUpdate = await quoteRepo.replaceLinesAndUpdate(
      created.id,
      computed(),
      "test-user",
      created.updatedAt,
    );

    // Secondo update usa ancora il token *originale* (ormai stale): simula
    // due utenti che hanno aperto il form nello stesso istante.
    await expect(
      quoteRepo.replaceLinesAndUpdate(
        created.id,
        computed({ lines: computed().lines.map((l) => ({ ...l, title: "Non deve salvarsi" })) }),
        "test-user",
        created.updatedAt,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Rollback totale: le righe del primo update restano quelle valide.
    const afterConflict = await quoteRepo.findById(created.id);
    expect(afterConflict?.lines).toHaveLength(1);
    expect(afterConflict?.lines[0].title).toBe(firstUpdate.lines[0].title);
    expect(afterConflict?.updatedAt.getTime()).toBe(firstUpdate.updatedAt.getTime());
  });
});

describe("quote.repository — diff-sync delle righe", () => {
  it("aggiorna le righe con id, crea quelle senza e cancella le omesse", async () => {
    const client = await createClient("ZIntegTest DiffSync SRL");
    const quote = await createQuote(client.id, "ZIntegTest-DIFF-1");

    const prima = await quoteRepo.replaceLinesAndUpdate(
      quote.id,
      computed({ lines: [line("Prima", 0), line("Seconda", 1)] }),
      "test-user",
    );
    const [uno, due] = prima.lines;

    const dopo = await quoteRepo.replaceLinesAndUpdate(
      quote.id,
      computed({
        lines: [line("Prima aggiornata", 0, { id: uno.id }), line("Terza", 1)],
      }),
      "test-user",
    );

    // L'id della riga aggiornata sopravvive (prima delete+create lo cambiava a
    // ogni salvataggio), la riga omessa sparisce, quella senza id è nuova.
    expect(dopo.lines.map((l) => l.title)).toEqual(["Prima aggiornata", "Terza"]);
    expect(dopo.lines[0].id).toBe(uno.id);
    expect(dopo.lines.map((l) => l.id)).not.toContain(due.id);
  });

  it("id di riga appartenente a un altro preventivo → ConflictError, niente scritto", async () => {
    const client = await createClient("ZIntegTest DiffSync Estranea SRL");
    const mio = await createQuote(client.id, "ZIntegTest-DIFF-2");
    const altrui = await createQuote(client.id, "ZIntegTest-DIFF-3");

    const miePrima = await quoteRepo.replaceLinesAndUpdate(
      mio.id,
      computed({ lines: [line("Mia", 0)] }),
      "test-user",
    );
    const altrui1 = await quoteRepo.replaceLinesAndUpdate(
      altrui.id,
      computed({ lines: [line("Altrui", 0)] }),
      "test-user",
    );

    await expect(
      quoteRepo.replaceLinesAndUpdate(
        mio.id,
        computed({ lines: [line("Rubata", 0, { id: altrui1.lines[0].id })] }),
        "test-user",
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const dopo = await quoteRepo.findById(mio.id);
    expect(dopo?.lines.map((l) => l.title)).toEqual(
      miePrima.lines.map((l) => l.title),
    );
  });
});

describe("quote.repository updateDocument() — documento preventivo", () => {
  it("clausole: round-trip, aggiornamento per id e cancellazione delle omesse", async () => {
    const client = await createClient("ZIntegTest Clausole SRL");
    const quote = await createQuote(client.id, "ZIntegTest-CLA-1");

    const prima = await quoteRepo.updateDocument(
      quote.id,
      {
        clauses: [
          { position: 0, title: "Prima", bodyHtml: "<p>uno</p>" },
          { position: 1, title: "Seconda", bodyHtml: "<p>due</p>" },
        ],
      },
      "test-user",
    );
    expect(prima.clauses.map((c) => c.title)).toEqual(["Prima", "Seconda"]);

    const tenuta = prima.clauses[0];
    const dopo = await quoteRepo.updateDocument(
      quote.id,
      {
        clauses: [
          { id: tenuta.id, position: 0, title: "Prima rivista", bodyHtml: "<p>uno bis</p>" },
        ],
      },
      "test-user",
    );
    expect(dopo.clauses).toHaveLength(1);
    expect(dopo.clauses[0].id).toBe(tenuta.id);
    expect(dopo.clauses[0].title).toBe("Prima rivista");
  });

  it("le colonne Json fanno round-trip e non sono mai null", async () => {
    const client = await createClient("ZIntegTest Json SRL");
    const quote = await createQuote(client.id, "ZIntegTest-JSON-1");

    // Alla creazione valgono i default non-null: liste vuote, non NULL.
    const appena = await quoteRepo.findById(quote.id);
    expect(appena?.timelineItems).toEqual([]);
    expect(appena?.sectionsConfig).toEqual([]);

    const dopo = await quoteRepo.updateDocument(
      quote.id,
      {
        timelineItems: [{ label: "Analisi", period: "Settimana 1" }],
        sectionsConfig: [{ key: "garanzia", enabled: true, position: 0 }],
      },
      "test-user",
    );
    expect(dopo.timelineItems).toEqual([{ label: "Analisi", period: "Settimana 1" }]);
    expect(dopo.sectionsConfig[0].key).toBe("garanzia");
  });
});

describe("quote.repository — versioni del documento", () => {
  // Snapshot ridotto: qui si prova il vincolo di unicità, non la forma del
  // documento (che è responsabilità del service).
  const snapshot = { templateId: "qursor-standard-v1" } as unknown as QuoteDocumentSnapshot;

  it("versionNumber è unico per preventivo e nextVersionNumber avanza", async () => {
    const client = await createClient("ZIntegTest Versioni SRL");
    const quote = await createQuote(client.id, "ZIntegTest-VER-1");

    expect(await quoteRepo.nextVersionNumber(quote.id)).toBe(1);
    await quoteRepo.createQuoteVersion({
      quoteId: quote.id,
      versionNumber: 1,
      snapshot,
      templateId: "qursor-standard-v1",
      createdById: "test-user",
    });
    expect(await quoteRepo.nextVersionNumber(quote.id)).toBe(2);

    await expect(
      quoteRepo.createQuoteVersion({
        quoteId: quote.id,
        versionNumber: 1,
        snapshot,
        templateId: "qursor-standard-v1",
        createdById: "test-user",
      }),
    ).rejects.toThrow();

    const versioni = await quoteRepo.listQuoteVersions(quote.id);
    expect(versioni).toHaveLength(1);
    expect(await quoteRepo.getQuoteVersion(quote.id, versioni[0].id)).not.toBeNull();
  });
});

describe("quote.repository create()", () => {
  it("persiste le righe in ordine di position e restituisce numeri, non Decimal", async () => {
    const client = await createClient("ZIntegTest Create SRL");
    const created = await quoteRepo.create(
      {
        ...computed({
          subtotalAmount: 1234.56,
          taxAmount: 271.6,
          totalAmount: 1506.16,
          lines: [
            {
              position: 1,
              title: "Seconda riga",
              description: null,
              quantity: 2,
              unitPrice: 117.28,
              taxRate: 22,
              discountAmount: 0,
              lineTotal: 234.56,
            },
            {
              position: 0,
              title: "Prima riga",
              description: "con descrizione",
              quantity: 1,
              unitPrice: 1000,
              taxRate: 22,
              discountAmount: 0,
              lineTotal: 1000,
            },
          ],
        }),
        clientId: client.id,
        issuedByUserId: "test-user",
        number: "ZIntegTest-CREATE-1",
        issueDate: new Date("2026-04-01T00:00:00Z"),
        currency: "EUR",
      },
      "test-user",
    );
    quoteIds.push(created.id);

    // Le righe vengono restituite ordinate per position, non per inserimento.
    expect(created.lines.map((l) => l.title)).toEqual(["Prima riga", "Seconda riga"]);
    expect(created.lines[1].quantity).toBe(2);
    // I centesimi devono sopravvivere al round-trip Decimal(12,2) → number.
    expect(created.subtotalAmount).toBe(1234.56);
    expect(created.totalAmount).toBe(1506.16);
    expect(typeof created.totalAmount).toBe("number");
    expect(created.pdfs).toEqual([]);
    expect(created.status).toBe(QuoteStatus.draft);
  });
});

describe("quote.repository createDuplicate()", () => {
  it("crea righe e clausole nella stessa create() annidata, sempre draft e senza PDF/versioni", async () => {
    const client = await createClient("ZIntegTest Duplica SRL");
    const created = await quoteRepo.createDuplicate(
      {
        ...computed({ lines: [line("Sviluppo", 0, { quantity: 2, lineTotal: 200 })] }),
        clientId: client.id,
        issuedByUserId: "test-user",
        number: "ZIntegTest-DUP-1",
        title: "Sito web (copia)",
        issueDate: new Date("2026-04-01T00:00:00Z"),
        currency: "EUR",
        subtitle: "Sottotitolo",
        subject: "Oggetto",
        introHtml: "<p>intro</p>",
        templateId: "qursor-standard-v1",
        timelineItems: [{ label: "Fase 1", period: "Giu 2026" }],
        sectionsConfig: [],
        clauses: [
          { position: 0, title: "Pagamento", bodyHtml: "<p>30gg</p>", sourceTemplateId: null },
        ],
      },
      "test-user",
    );
    quoteIds.push(created.id);

    expect(created.status).toBe(QuoteStatus.draft);
    expect(created.lines.map((l) => l.title)).toEqual(["Sviluppo"]);
    expect(created.clauses).toHaveLength(1);
    expect(created.clauses[0]).toMatchObject({
      title: "Pagamento",
      bodyHtml: "<p>30gg</p>",
      sourceTemplateId: null,
    });
    expect(created.subtitle).toBe("Sottotitolo");
    expect(created.timelineItems).toEqual([{ label: "Fase 1", period: "Giu 2026" }]);
    expect(created.pdfs).toEqual([]);
  });
});

describe("quote.repository changeStatus() — write guardata", () => {
  it("stato atteso corretto: cambia stato e valorizza acceptedAt", async () => {
    const client = await createClient("ZIntegTest Stato SRL");
    const quote = await createQuote(client.id, "ZIntegTest-ST-1", {
      status: QuoteStatus.sent,
    });
    const acceptedAt = new Date("2026-04-10T09:00:00Z");

    const updated = await quoteRepo.changeStatus(
      quote.id,
      QuoteStatus.accepted,
      { acceptedAt },
      "test-user",
      QuoteStatus.sent,
    );

    expect(updated.status).toBe(QuoteStatus.accepted);
    expect(updated.acceptedAt?.getTime()).toBe(acceptedAt.getTime());
  });

  it("stato già cambiato da un altro utente: ConflictError e stato invariato", async () => {
    // È la guardia contro la doppia fatturazione: due richieste concorrenti
    // partite da "accepted" non devono passare entrambe a "invoiced".
    const client = await createClient("ZIntegTest Stato Conflitto SRL");
    const quote = await createQuote(client.id, "ZIntegTest-ST-2", {
      status: QuoteStatus.accepted,
    });

    await quoteRepo.changeStatus(
      quote.id,
      QuoteStatus.invoiced,
      {},
      "test-user",
      QuoteStatus.accepted,
    );

    await expect(
      quoteRepo.changeStatus(
        quote.id,
        QuoteStatus.invoiced,
        {},
        "altro-utente",
        QuoteStatus.accepted,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const dopo = await quoteRepo.findById(quote.id);
    expect(dopo?.status).toBe(QuoteStatus.invoiced);
  });

  it("un preventivo cancellato non può cambiare stato", async () => {
    const client = await createClient("ZIntegTest Stato Cancellato SRL");
    const quote = await createQuote(client.id, "ZIntegTest-ST-3", {
      status: QuoteStatus.sent,
    });
    await quoteRepo.softDelete(quote.id, "test-user");

    await expect(
      quoteRepo.changeStatus(
        quote.id,
        QuoteStatus.accepted,
        {},
        "test-user",
        QuoteStatus.sent,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("quote.repository softDelete()", () => {
  it("il preventivo cancellato sparisce da findById e dalla lista", async () => {
    const client = await createClient("ZIntegTest Soft Delete SRL");
    const vivo = await createQuote(client.id, "ZIntegTest-DEL-vivo");
    const morto = await createQuote(client.id, "ZIntegTest-DEL-morto");

    const deleted = await quoteRepo.softDelete(morto.id, "test-user");
    expect(deleted.deletedAt).toBeInstanceOf(Date);

    expect(await quoteRepo.findById(morto.id)).toBeNull();
    const res = await quoteRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest-DEL" });
    expect(res.total).toBe(1);
    expect(res.items[0].id).toBe(vivo.id);
  });
});

describe("quote.repository list() — filtri e ordinamento", () => {
  it("filtra per stato e per cliente", async () => {
    const uno = await createClient("ZIntegTest Filtri Uno");
    const due = await createClient("ZIntegTest Filtri Due");
    const bozza = await createQuote(uno.id, "ZIntegTest-F-1", {
      status: QuoteStatus.draft,
    });
    await createQuote(uno.id, "ZIntegTest-F-2", { status: QuoteStatus.sent });
    await createQuote(due.id, "ZIntegTest-F-3", { status: QuoteStatus.draft });

    const perStato = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-F-",
      status: QuoteStatus.draft,
    });
    expect(perStato.total).toBe(2);

    const perCliente = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-F-",
      clientId: uno.id,
    });
    expect(perCliente.total).toBe(2);

    const entrambi = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-F-",
      status: QuoteStatus.draft,
      clientId: uno.id,
    });
    expect(entrambi.items.map((q) => q.id)).toEqual([bozza.id]);
  });

  it("senza sort ordina per createdAt desc (il più recente per primo)", async () => {
    const client = await createClient("ZIntegTest Ordine SRL");
    const primo = await createQuote(client.id, "ZIntegTest-ORD-1");
    const secondo = await createQuote(client.id, "ZIntegTest-ORD-2");

    const desc = await quoteRepo.list({ page: 1, pageSize: 20, search: "ZIntegTest-ORD" });
    expect(desc.items.map((q) => q.id)).toEqual([secondo.id, primo.id]);

    const asc = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-ORD",
      dir: "asc",
    });
    expect(asc.items.map((q) => q.id)).toEqual([primo.id, secondo.id]);
  });

  it("sort=client rispetta dir=desc esplicito", async () => {
    const alpha = await createClient("ZIntegTest CliOrd Alpha");
    const zeta = await createClient("ZIntegTest CliOrd Zeta");
    const qAlpha = await createQuote(alpha.id, "ZIntegTest-CO-1");
    const qZeta = await createQuote(zeta.id, "ZIntegTest-CO-2");

    const res = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-CO-",
      sort: "client",
      dir: "desc",
    });
    expect(res.items.map((q) => q.id)).toEqual([qZeta.id, qAlpha.id]);
  });
});

describe("quote.repository — totali di riepilogo", () => {
  it("sumTotalAmount esclude gli stati negativi quando non si filtra per stato", async () => {
    const client = await createClient("ZIntegTest Totali SRL");
    await createQuote(client.id, "ZIntegTest-TOT-1", {
      status: QuoteStatus.sent,
      totalAmount: 100,
    });
    await createQuote(client.id, "ZIntegTest-TOT-2", {
      status: QuoteStatus.accepted,
      totalAmount: 50.5,
    });
    for (const negativo of [
      QuoteStatus.rejected,
      QuoteStatus.expired,
      QuoteStatus.cancelled,
    ]) {
      await createQuote(client.id, `ZIntegTest-TOT-${negativo}`, {
        status: negativo,
        totalAmount: 999,
      });
    }

    const somma = await quoteRepo.sumTotalAmount({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-TOT-",
    });
    expect(somma).toBe(150.5);
  });

  it("sumTotalAmount include lo stato negativo se filtrato esplicitamente", async () => {
    // Comportamento voluto: se l'utente chiede "solo i rifiutati", il totale
    // deve rispondere sui rifiutati, non azzerarsi.
    const client = await createClient("ZIntegTest Totali Negativi SRL");
    await createQuote(client.id, "ZIntegTest-TNEG-1", {
      status: QuoteStatus.rejected,
      totalAmount: 300,
    });
    await createQuote(client.id, "ZIntegTest-TNEG-2", {
      status: QuoteStatus.sent,
      totalAmount: 10,
    });

    const somma = await quoteRepo.sumTotalAmount({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-TNEG-",
      status: QuoteStatus.rejected,
    });
    expect(somma).toBe(300);
  });

  it("sumTotalAmount esclude i cancellati e vale 0 (non null) se non c'è nulla", async () => {
    const client = await createClient("ZIntegTest Totali Vuoti SRL");
    const quote = await createQuote(client.id, "ZIntegTest-TVUOTO-1", {
      status: QuoteStatus.sent,
      totalAmount: 42,
    });
    await quoteRepo.softDelete(quote.id, "test-user");

    const somma = await quoteRepo.sumTotalAmount({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-TVUOTO-",
    });
    expect(somma).toBe(0);
  });

  it("sumAcceptedAmount somma solo gli accettati: esclude bozze, inviati, fatturati e rifiutati", async () => {
    const client = await createClient("ZIntegTest Aperti SRL");
    await createQuote(client.id, "ZIntegTest-OPEN-1", {
      status: QuoteStatus.draft,
      totalAmount: 10,
    });
    await createQuote(client.id, "ZIntegTest-OPEN-2", {
      status: QuoteStatus.sent,
      totalAmount: 20,
    });
    await createQuote(client.id, "ZIntegTest-OPEN-3", {
      status: QuoteStatus.accepted,
      totalAmount: 30,
    });
    await createQuote(client.id, "ZIntegTest-OPEN-4", {
      status: QuoteStatus.invoiced,
      totalAmount: 1000,
    });
    await createQuote(client.id, "ZIntegTest-OPEN-5", {
      status: QuoteStatus.rejected,
      totalAmount: 1000,
    });

    expect(await quoteRepo.sumAcceptedAmount({ search: "ZIntegTest-OPEN-" })).toBe(30);
  });

  it("sumInvoicedAmount somma solo i fatturati", async () => {
    const client = await createClient("ZIntegTest Fatturati SRL");
    await createQuote(client.id, "ZIntegTest-INV-1", {
      status: QuoteStatus.invoiced,
      totalAmount: 250,
    });
    await createQuote(client.id, "ZIntegTest-INV-2", {
      status: QuoteStatus.accepted,
      totalAmount: 999,
    });

    expect(await quoteRepo.sumInvoicedAmount({ search: "ZIntegTest-INV-" })).toBe(250);
  });

  it("sumAcceptedAmount senza filtri (barra dell'obiettivo) ignora inviati e bozze", async () => {
    // Si misura il delta rispetto alla base, così il test regge anche su un DB
    // che contiene già altri preventivi.
    const prima = await quoteRepo.sumAcceptedAmount();
    const client = await createClient("ZIntegTest Potenziale SRL");
    await createQuote(client.id, "ZIntegTest-POT-1", {
      status: QuoteStatus.sent,
      totalAmount: 70,
    });
    await createQuote(client.id, "ZIntegTest-POT-2", {
      status: QuoteStatus.accepted,
      totalAmount: 30,
    });
    await createQuote(client.id, "ZIntegTest-POT-3", {
      status: QuoteStatus.draft,
      totalAmount: 500,
    });

    const dopo = await quoteRepo.sumAcceptedAmount();
    expect(dopo - prima).toBe(30);
  });
});

describe("quote.repository — PDF", () => {
  it("latestPdfVersion parte da 0 e restituisce la versione massima, non l'ultima creata", async () => {
    const client = await createClient("ZIntegTest Pdf SRL");
    const quote = await createQuote(client.id, "ZIntegTest-PDF-1");
    expect(await quoteRepo.latestPdfVersion(quote.id)).toBe(0);

    // Inserite in ordine inverso: se la query usasse createdAt invece di
    // version restituirebbe 1.
    await quoteRepo.addPdf({
      quoteId: quote.id,
      version: 2,
      fileName: "prv-v2.pdf",
      storageBackend: "s3",
      storageKey: "quotes/prv-v2.pdf",
      fileSize: 2048,
      generatedById: "test-user",
    });
    await quoteRepo.addPdf({
      quoteId: quote.id,
      version: 1,
      fileName: "prv-v1.pdf",
      storageBackend: "s3",
      storageKey: "quotes/prv-v1.pdf",
      fileSize: 1024,
      generatedById: "test-user",
    });

    expect(await quoteRepo.latestPdfVersion(quote.id)).toBe(2);
  });

  it("addPdf/getPdf fanno round-trip e findById espone i pdf dal più recente", async () => {
    const client = await createClient("ZIntegTest Pdf Round SRL");
    const quote = await createQuote(client.id, "ZIntegTest-PDF-2");
    const v1 = await quoteRepo.addPdf({
      quoteId: quote.id,
      version: 1,
      fileName: "round-v1.pdf",
      storageBackend: "s3",
      storageKey: "quotes/round-v1.pdf",
      fileSize: 111,
      generatedById: "test-user",
    });
    await quoteRepo.addPdf({
      quoteId: quote.id,
      version: 2,
      fileName: "round-v2.pdf",
      storageBackend: "s3",
      storageKey: "quotes/round-v2.pdf",
      fileSize: 222,
      generatedById: null,
    });

    // getPdf serve al download: deve restituire anche la chiave di storage.
    const letto = await quoteRepo.getPdf(v1.id);
    expect(letto?.storageKey).toBe("quotes/round-v1.pdf");
    expect(letto?.fileSize).toBe(111);

    const conPdf = await quoteRepo.findById(quote.id);
    expect(conPdf?.pdfs.map((p) => p.version)).toEqual([2, 1]);
  });

  it("getPdf su un id inesistente restituisce null", async () => {
    expect(await quoteRepo.getPdf("pdf-inesistente")).toBeNull();
  });

  it("(quoteId, version) è unico: la stessa versione non si registra due volte", async () => {
    const client = await createClient("ZIntegTest Pdf Unico SRL");
    const quote = await createQuote(client.id, "ZIntegTest-PDF-3");
    const pdf = {
      quoteId: quote.id,
      version: 1,
      fileName: "unico-v1.pdf",
      storageBackend: "s3",
      storageKey: "quotes/unico-v1.pdf",
      fileSize: 10,
      generatedById: "test-user",
    };
    await quoteRepo.addPdf(pdf);

    // Prima il vincolo esisteva solo nel service (latestPdfVersion + 1): due
    // generazioni concorrenti producevano due righe con la stessa versione.
    await expect(
      quoteRepo.addPdf({ ...pdf, storageKey: "quotes/unico-v1-bis.pdf" }),
    ).rejects.toThrow();

    expect((await quoteRepo.getPdfByVersion(quote.id, 1))?.fileName).toBe("unico-v1.pdf");
  });
});

describe("quote.repository — varianti senza filtri", () => {
  it("sumAcceptedAmount e sumInvoicedAmount senza ricerca lavorano su tutto l'archivio", async () => {
    // Sono le versioni usate dalla dashboard: nessun filtro, si misura il delta
    // per non dipendere dai preventivi già presenti nel DB.
    const accettatiPrima = await quoteRepo.sumAcceptedAmount();
    const fatturatiPrima = await quoteRepo.sumInvoicedAmount();

    const client = await createClient("ZIntegTest Globali SRL");
    await createQuote(client.id, "ZIntegTest-GLOB-1", {
      status: QuoteStatus.accepted,
      totalAmount: 15,
    });
    await createQuote(client.id, "ZIntegTest-GLOB-2", {
      status: QuoteStatus.invoiced,
      totalAmount: 25,
    });

    expect((await quoteRepo.sumAcceptedAmount()) - accettatiPrima).toBe(15);
    expect((await quoteRepo.sumInvoicedAmount()) - fatturatiPrima).toBe(25);
  });

  it("una ricerca senza risultati vale 0, non null", async () => {
    expect(await quoteRepo.sumAcceptedAmount({ search: "ZIntegTest-NESSUN-MATCH" })).toBe(0);
    expect(await quoteRepo.sumInvoicedAmount({ search: "ZIntegTest-NESSUN-MATCH" })).toBe(0);
  });

  it("sort=client senza dir esplicito ordina in ascendente", async () => {
    const alpha = await createClient("ZIntegTest DirDef Alpha");
    const zeta = await createClient("ZIntegTest DirDef Zeta");
    const qZeta = await createQuote(zeta.id, "ZIntegTest-DD-1");
    const qAlpha = await createQuote(alpha.id, "ZIntegTest-DD-2");

    const res = await quoteRepo.list({
      page: 1,
      pageSize: 20,
      search: "ZIntegTest-DD-",
      sort: "client",
    });
    expect(res.items.map((q) => q.id)).toEqual([qAlpha.id, qZeta.id]);
  });

  it("replaceLinesAndUpdate senza token aggiorna comunque (locking opzionale)", async () => {
    // Il token è opzionale: i chiamanti che non hanno un updatedAt da
    // confrontare (es. aggiornamenti di servizio) devono poter scrivere.
    const client = await createClient("ZIntegTest No Token SRL");
    const created = await createQuote(client.id, "ZIntegTest-NOTOK-1");

    const updated = await quoteRepo.replaceLinesAndUpdate(
      created.id,
      computed({ lines: computed().lines.map((l) => ({ ...l, title: "Senza token" })) }),
      "test-user",
    );

    expect(updated.lines[0].title).toBe("Senza token");
  });
});

describe("quote.repository list() — senza ricerca", () => {
  it("elenca i preventivi di un cliente senza filtro di testo (pagina cliente)", async () => {
    const client = await createClient("ZIntegTest Solo Cliente SRL");
    const primo = await createQuote(client.id, "ZIntegTest-SC-1");
    const secondo = await createQuote(client.id, "ZIntegTest-SC-2");

    const res = await quoteRepo.list({ page: 1, pageSize: 20, clientId: client.id });
    expect(res.total).toBe(2);
    expect(res.items.map((q) => q.id)).toEqual([secondo.id, primo.id]);
  });
});

describe("quote.repository list() — filtro progetto", () => {
  it("con projectId restituisce solo i preventivi di quel progetto", async () => {
    const c = await createClient("Cliente Filtro Progetto");
    const projectId = `integ-proj-${Date.now()}`;
    const mio = await createQuote(c.id, `PRJ-${Date.now()}-1`);
    await prisma.quote.update({ where: { id: mio.id }, data: { projectId } });
    await createQuote(c.id, `PRJ-${Date.now()}-2`);

    const res = await quoteRepo.list(listQuotesQuerySchema.parse({ projectId }));
    expect(res.items.map((q) => q.id)).toEqual([mio.id]);
  });
});
