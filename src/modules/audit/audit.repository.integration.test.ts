import { afterEach, beforeEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { prisma, platformDb } from "@/lib/db";
import * as auditRepo from "./audit.repository";
import type { AuditRepoQuery } from "./audit.types";

/**
 * Integration test dei filtri di lettura dell'audit su PostgreSQL reale.
 *
 * Non sono verificabili con Prisma mockato: dipendono da come Postgres combina
 * l'`OR` della ricerca libera con l'esclusione di sicurezza (`entityType
 * notIn`), dal `contains` case-insensitive, dal filtro sulla relazione autore
 * e dall'ordinamento a parità di timestamp.
 *
 * Le entry di prova vivono tutte nel 2001 e ogni query è confinata a
 * quell'anno: il database di sviluppo contiene audit reali che non vanno né
 * toccati né contati.
 */

const ANNO = {
  from: new Date("2001-01-01T00:00:00.000Z"),
  to: new Date("2001-12-31T23:59:59.999Z"),
};

let auditIds: string[] = [];
let userIds: string[] = [];

beforeEach(() => {
  auditIds = [];
  userIds = [];
});

afterEach(async () => {
  await prisma.auditLog.deleteMany({ where: { id: { in: auditIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
});

async function creaUtente(name: string) {
  const user = await platformDb.user.create({
    data: {
      name,
      email: `${name.replace(/\s+/g, ".").toLowerCase()}.${Date.now()}@audit.test`,
      // Senza una membership nell'azienda la policy su User nasconde l'autore: comparirebbe "Ex membro".
      memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: "member" } },
    },
  });
  userIds.push(user.id);
  return user;
}

async function creaEntry(data: {
  action: string;
  entityType: string;
  entityId: string;
  userId?: string | null;
  createdAt?: string;
  before?: object;
  after?: object;
}) {
  const row = await prisma.auditLog.create({
    data: {
      action: data.action,
      entityType: data.entityType,
      entityId: data.entityId,
      userId: data.userId ?? null,
      createdAt: new Date(data.createdAt ?? "2001-06-15T10:00:00.000Z"),
      before: data.before,
      after: data.after,
    },
  });
  auditIds.push(row.id);
  return row;
}

function lista(query: Partial<AuditRepoQuery>, excluded: string[] = []) {
  return auditRepo.list({ page: 1, pageSize: 50, ...ANNO, ...query }, excluded);
}

describe("list, autore non leggibile", () => {
  it("utente leggibile: il suo nome", async () => {
    const mario = await creaUtente("Mario Ex");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "ex1", userId: mario.id });
    const res = await lista({ entityId: "ex1" });
    expect(res.items.map((i) => i.userName)).toEqual(["Mario Ex"]);
  });

  it("operatore senza userId: il suo nome", async () => {
    await creaEntry({
      action: "support.session_started",
      entityType: "SupportSession",
      entityId: "ex2",
      after: { operatorName: "Operatrice Supporto" },
    });
    const res = await lista({ entityId: "ex2" });
    expect(res.items.map((i) => i.userName)).toEqual(["Operatrice Supporto"]);
  });

  it("senza utente e senza operatore (sistema): resta null", async () => {
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "ex4" });
    const res = await lista({ entityId: "ex4" });
    expect(res.items.map((i) => i.userName)).toEqual([null]);
  });
});

describe("list, filtri di base", () => {
  it("restituisce le entry dell'intervallo con l'autore risolto per nome", async () => {
    const mario = await creaUtente("Mario Rossi");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: mario.id });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "c1" });

    const res = await lista({});

    expect(res.total).toBe(2);
    const conAutore = res.items.find((i) => i.userId === mario.id);
    expect(conAutore?.userName).toBe("Mario Rossi");
    // Azione di sistema: nessun autore, ma la entry resta leggibile.
    expect(res.items.find((i) => i.userId === null)?.userName).toBeNull();
  });

  it("ipAddress e userAgent arrivano fino alla UI", async () => {
    const row = await prisma.auditLog.create({
      data: {
        action: "user.role_changed",
        entityType: "User",
        entityId: "u1",
        createdAt: new Date("2001-06-15T10:00:00.000Z"),
        ipAddress: "10.0.0.7",
        userAgent: "Mozilla/5.0 (Test)",
      },
    });
    auditIds.push(row.id);

    const res = await lista({});

    expect(res.items[0].ipAddress).toBe("10.0.0.7");
    expect(res.items[0].userAgent).toBe("Mozilla/5.0 (Test)");
  });

  it("filtra per entità, azione e autore", async () => {
    const anna = await creaUtente("Anna Bianchi");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: anna.id });
    await creaEntry({ action: "invoice.created", entityType: "Invoice", entityId: "i1", userId: anna.id });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c2" });

    expect((await lista({ entityType: "Client" })).total).toBe(2);
    expect((await lista({ action: "invoice.created" })).total).toBe(1);
    expect((await lista({ userId: anna.id })).total).toBe(2);
    expect((await lista({ entityId: "c2" })).total).toBe(1);
  });

  it("i filtri si combinano in AND, non in OR", async () => {
    const anna = await creaUtente("Anna Verdi");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: anna.id });
    await creaEntry({ action: "invoice.created", entityType: "Invoice", entityId: "i1", userId: anna.id });

    const res = await lista({ userId: anna.id, entityType: "Invoice" });

    expect(res.total).toBe(1);
    expect(res.items[0].entityType).toBe("Invoice");
  });
});

describe("list, intervallo di date", () => {
  it("gli estremi sono inclusi", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", createdAt: "2001-01-01T00:00:00.000Z" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c2", createdAt: "2001-12-31T23:59:59.999Z" });

    expect((await lista({})).total).toBe(2);
  });

  it("taglia fuori quello che sta appena oltre i bordi", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", createdAt: "2001-06-15T10:00:00.000Z" });

    expect((await lista({ from: new Date("2001-06-15T10:00:00.001Z") })).total).toBe(0);
    expect((await lista({ to: new Date("2001-06-15T09:59:59.999Z") })).total).toBe(0);
  });

  it("solo `from` o solo `to` restano filtri validi", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "vecchia", createdAt: "2001-03-01T10:00:00.000Z" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "recente", createdAt: "2001-09-01T10:00:00.000Z" });

    const dopoGiugno = await lista({ from: new Date("2001-06-01T00:00:00.000Z") });
    expect(dopoGiugno.items.map((i) => i.entityId)).toEqual(["recente"]);
  });
});

describe("list, ricerca libera", () => {
  it("cerca nell'id entità ignorando le maiuscole", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "clAbC123" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "zzz999" });

    const res = await lista({ search: "abc" });

    expect(res.items.map((i) => i.entityId)).toEqual(["clAbC123"]);
  });

  it("cerca nel nome dell'autore attraverso la relazione", async () => {
    const gio = await creaUtente("Giovanna Neri");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: gio.id });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c2" });

    const res = await lista({ search: "giovanna" });

    expect(res.items.map((i) => i.entityId)).toEqual(["c1"]);
  });

  it("cerca nella chiave tecnica dell'azione", async () => {
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    expect((await lista({ search: "money_movement" })).total).toBe(1);
  });

  it("le chiavi tradotte dalle etichette allargano la ricerca", async () => {
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    // "movimento" non compare in nessuna colonna: senza l'espansione del
    // service questa ricerca non troverebbe niente.
    const senzaEspansione = await lista({ search: "movimento" });
    expect(senzaEspansione.total).toBe(0);

    const conEspansione = await lista({
      search: "movimento",
      searchActions: ["money_movement.created"],
    });
    expect(conEspansione.items.map((i) => i.entityId)).toEqual(["m1"]);
  });

  it("le liste di chiavi vuote non allargano la ricerca a tutto", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await lista({ search: "inesistente", searchActions: [], searchEntityTypes: [] });

    expect(res.total).toBe(0);
  });
});

describe("list, esclusione di sicurezza", () => {
  it("le entità escluse spariscono anche senza altri filtri", async () => {
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await lista({}, ["MoneyMovement"]);

    expect(res.items.map((i) => i.entityType)).toEqual(["Client"]);
    expect(res.total).toBe(1);
  });

  it("la ricerca libera non aggira l'esclusione", async () => {
    // Il caso che conta: un member senza il modulo soldi cerca "movimento".
    // Se l'OR della ricerca finisse allo stesso livello del `notIn`, il filtro
    // di sicurezza sparirebbe proprio nella query che lo mette alla prova.
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await lista(
      {
        search: "movimento",
        searchActions: ["money_movement.created"],
        searchEntityTypes: ["MoneyMovement"],
      },
      ["MoneyMovement"],
    );

    expect(res.items).toEqual([]);
    expect(res.total).toBe(0);
  });

  it("chiedere esplicitamente un'entità esclusa non la sblocca", async () => {
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });

    const res = await lista({ entityType: "MoneyMovement" }, ["MoneyMovement"]);

    expect(res.total).toBe(0);
  });

  it("l'esclusione non tocca le altre entità economiche consentite", async () => {
    await creaEntry({ action: "quote.created", entityType: "Quote", entityId: "q1" });
    await creaEntry({ action: "payment.created", entityType: "Payment", entityId: "p1" });

    const res = await lista({}, ["Payment"]);

    expect(res.items.map((i) => i.entityType)).toEqual(["Quote"]);
  });
});

describe("list, nomi storici dell'entità", () => {
  it("un filtro copre tutti i nomi con cui l'entità è stata registrata", async () => {
    // Il sidecar collaborativo scriveva `quote`, i service scrivono `Quote`.
    await creaEntry({ action: "quote.created", entityType: "Quote", entityId: "q1" });
    await creaEntry({ action: "collab.edit", entityType: "quote", entityId: "q1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await lista({ entityTypes: ["Quote", "quote"] });

    expect(res.total).toBe(2);
  });

  it("senza espansione resta il solo nome richiesto", async () => {
    await creaEntry({ action: "quote.created", entityType: "Quote", entityId: "q1" });
    await creaEntry({ action: "collab.edit", entityType: "quote", entityId: "q1" });

    expect((await lista({ entityType: "Quote" })).total).toBe(1);
  });

  it("l'esclusione di sicurezza copre anche il nome storico", async () => {
    // Un member senza il modulo preventivi non deve vedere nemmeno le
    // modifiche collaborative su un preventivo, registrate come `quote`.
    await creaEntry({ action: "collab.edit", entityType: "quote", entityId: "q1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await lista({}, ["Quote", "quote"]);

    expect(res.items.map((i) => i.entityType)).toEqual(["Client"]);
  });
});

describe("list, ordinamento e paginazione", () => {
  it("le entry più recenti vengono prima", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "vecchia", createdAt: "2001-03-01T10:00:00.000Z" });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "nuova", createdAt: "2001-09-01T10:00:00.000Z" });

    expect((await lista({})).items.map((i) => i.entityId)).toEqual(["nuova", "vecchia"]);
  });

  it("a parità di istante l'ordine è totale: nessuna entry si ripete fra le pagine", async () => {
    // Due entry scritte nella stessa transazione condividono il timestamp al
    // microsecondo: senza un secondo criterio l'ordine lo decide il piano di
    // esecuzione e la stessa entry può comparire su due pagine (o su nessuna).
    const stesso = "2001-05-05T12:00:00.000Z";
    for (const id of ["a1", "a2", "a3", "a4"]) {
      await creaEntry({ action: "client.created", entityType: "Client", entityId: id, createdAt: stesso });
    }

    const p1 = await auditRepo.list({ page: 1, pageSize: 2, ...ANNO }, []);
    const p2 = await auditRepo.list({ page: 2, pageSize: 2, ...ANNO }, []);

    const visti = [...p1.items, ...p2.items].map((i) => i.id);
    expect(new Set(visti).size).toBe(4);
    expect(p1.total).toBe(4);
    // L'ordine di spareggio è per id decrescente, non quello di inserimento
    // che il database restituirebbe da solo.
    expect(visti).toEqual([...visti].sort().reverse());
  });

  it("il conteggio totale ignora la paginazione", async () => {
    for (const id of ["b1", "b2", "b3"]) {
      await creaEntry({ action: "client.created", entityType: "Client", entityId: id });
    }

    const res = await auditRepo.list({ page: 1, pageSize: 1, ...ANNO }, []);

    expect(res.items).toHaveLength(1);
    expect(res.total).toBe(3);
  });
});

describe("stats", () => {
  const since = {
    today: new Date("2001-06-15T00:00:00.000Z"),
    week: new Date("2001-06-09T00:00:00.000Z"),
  };

  it("conta totale, giornata, settimana e persone distinte", async () => {
    const anna = await creaUtente("Anna Stat");
    const bruno = await creaUtente("Bruno Stat");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: anna.id, createdAt: "2001-06-15T09:00:00.000Z" });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "c1", userId: anna.id, createdAt: "2001-06-15T11:00:00.000Z" });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "c2", userId: bruno.id, createdAt: "2001-06-12T11:00:00.000Z" });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "c3", createdAt: "2001-02-01T11:00:00.000Z" });

    const res = await auditRepo.stats({ page: 1, pageSize: 20, ...ANNO }, [], since);

    expect(res).toEqual({ total: 4, today: 2, last7Days: 3, actors: 2 });
  });

  it("le azioni di sistema non contano come persone", async () => {
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });
    await creaEntry({ action: "client.updated", entityType: "Client", entityId: "c2" });

    const res = await auditRepo.stats({ page: 1, pageSize: 20, ...ANNO }, [], since);

    expect(res.total).toBe(2);
    expect(res.actors).toBe(0);
  });

  it("rispetta i filtri dell'elenco", async () => {
    const anna = await creaUtente("Anna Filtro");
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1", userId: anna.id });
    await creaEntry({ action: "invoice.created", entityType: "Invoice", entityId: "i1", userId: anna.id });

    const res = await auditRepo.stats(
      { page: 1, pageSize: 20, ...ANNO, entityType: "Invoice" },
      [],
      since,
    );

    expect(res.total).toBe(1);
  });

  it("rispetta l'esclusione di sicurezza", async () => {
    await creaEntry({ action: "money_movement.created", entityType: "MoneyMovement", entityId: "m1" });
    await creaEntry({ action: "client.created", entityType: "Client", entityId: "c1" });

    const res = await auditRepo.stats({ page: 1, pageSize: 20, ...ANNO }, ["MoneyMovement"], since);

    expect(res.total).toBe(1);
  });
});

describe("insertAuditLog", () => {
  it("scrive i payload JSON e li rilegge invariati", async () => {
    await auditRepo.insertAuditLog({
      userId: null,
      action: "client.updated",
      entityType: "Client",
      entityId: "cJson2001",
      before: { name: "ACME", totals: { net: 100 } },
      after: { name: "ACME Srl", totals: { net: 120 } },
    });
    const scritta = await prisma.auditLog.findFirst({ where: { entityId: "cJson2001" } });
    auditIds.push(scritta!.id);

    expect(scritta?.before).toEqual({ name: "ACME", totals: { net: 100 } });
    expect(scritta?.after).toEqual({ name: "ACME Srl", totals: { net: 120 } });
  });
});

describe("riga dell'azzeramento del supporto", () => {
  it("senza utente ma con il nome dell'operatore: l'autore e' l'operatore", async () => {
    const entityId = `u-bersaglio-${Date.now()}`;
    await creaEntry({ action: "totp.reset", entityType: "User", entityId, after: { operatorName: "Operatore Prova", reason: "Telefono perso" } });
    const { items } = await auditRepo.list({ page: 1, pageSize: 50, ...ANNO, entityId });
    expect(items).toHaveLength(1);
    expect(items[0]!.userId).toBeNull();
    expect(items[0]!.userName).toBe("Operatore Prova");
  });

  it("un'altra azione senza utente non prende il nome da `after`", async () => {
    const entityId = `u-altro-${Date.now()}`;
    await creaEntry({ action: "settings.ai_enabled", entityType: "User", entityId, after: { operatorName: "Non Deve Comparire" } });
    const { items } = await auditRepo.list({ page: 1, pageSize: 50, ...ANNO, entityId });
    expect(items[0]!.userName).toBeNull();
  });
});
