import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import * as repo from "./communication.repository";

/**
 * Integration test della casella email (`listEmails`, `countEmails`,
 * `findEmailInAddresses`, `listUnmatchedIdsByCounterpart`, `setEntity`) su
 * PostgreSQL reale: filtri combinati, ricerca case-insensitive e il vincolo
 * che un'email si apre solo dagli indirizzi dei propri account.
 *
 * Il DB è condiviso: la casella ha un indirizzo univoco per test, così le
 * query vedono solo le righe create qui; il cleanup cancella per id.
 */

let marker: string;
let box: string;
let commIds: string[] = [];
let clientIds: string[] = [];
let leadIds: string[] = [];

beforeEach(() => {
  marker = `integ-email-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  box = `box-${marker}@test.local`;
  commIds = [];
  clientIds = [];
  leadIds = [];
});

afterEach(async () => {
  await prisma.communication.deleteMany({ where: { id: { in: commIds } } });
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function email(data: {
  direction: "inbound" | "outbound";
  from: string;
  to: string;
  subject: string;
  body?: string;
  at: string;
  clientId?: string;
  leadId?: string;
  fromName?: string;
  deletedAt?: Date;
}) {
  const row = await prisma.communication.create({
    data: {
      kind: "email",
      direction: data.direction,
      fromAddress: data.from,
      toAddresses: data.to,
      subject: data.subject,
      body: data.body ?? "testo",
      occurredAt: new Date(data.at),
      clientId: data.clientId ?? null,
      leadId: data.leadId ?? null,
      metadata: data.fromName ? { fromName: data.fromName } : undefined,
      deletedAt: data.deletedAt ?? null,
    },
  });
  commIds.push(row.id);
  return row;
}

/** Casella tipo: una email per ogni caso da distinguere. */
async function seedMailbox() {
  const client = await prisma.client.create({ data: { name: `Ferrari ${marker}` } });
  clientIds.push(client.id);
  const lead = await prisma.lead.create({
    data: { name: "Sara", companyName: `Nova ${marker}` },
  });
  leadIds.push(lead.id);

  const fromClient = await email({
    direction: "inbound",
    from: "anna@ferrari.it",
    to: box,
    subject: "Preventivo sito",
    at: "2026-09-24T08:00:00Z",
    clientId: client.id,
    fromName: "Anna Ferrari",
  });
  const toLead = await email({
    direction: "outbound",
    from: box,
    to: "sara@nova.it",
    subject: "Proposta app",
    at: "2026-09-23T08:00:00Z",
    leadId: lead.id,
  });
  const unmatched = await email({
    direction: "inbound",
    from: "Luca@Gmail.com",
    to: box,
    subject: "Collaborazione",
    body: "Sono un fotografo freelance",
    at: "2026-09-22T08:00:00Z",
  });
  // Stesso mittente, ma verso un'altra casella: non è di questo utente.
  const otherMailbox = await email({
    direction: "inbound",
    from: "luca@gmail.com",
    to: `altro-${marker}@test.local`,
    subject: "Collaborazione",
    at: "2026-09-22T09:00:00Z",
  });
  await email({
    direction: "inbound",
    from: "x@y.it",
    to: box,
    subject: "Cancellata",
    at: "2026-09-24T09:00:00Z",
    deletedAt: new Date(),
  });
  return { client, lead, fromClient, toLead, unmatched, otherMailbox };
}

describe("communication.repository casella email", () => {
  it("elenca solo le email della casella, dalla più recente, con i nomi collegati", async () => {
    const { fromClient, toLead, unmatched, client } = await seedMailbox();

    const rows = await repo.listEmails({ addresses: [box] }, { skip: 0, take: 50 });

    expect(rows.map((r) => r.id)).toEqual([fromClient.id, toLead.id, unmatched.id]);
    expect(rows[0]).toMatchObject({
      clientName: client.name,
      leadName: null,
      fromName: "Anna Ferrari",
    });
    expect(rows[1]).toMatchObject({ clientName: null, leadName: `Nova ${marker}` });
    expect(await repo.countEmails({ addresses: [box] })).toBe(3);
  });

  it.each([
    ["direzione inviata", { direction: "outbound" as const }, ["toLead"]],
    ["solo da collegare", { onlyUnmatched: true }, ["unmatched"]],
    ["ricerca nel corpo", { search: "fotografo" }, ["unmatched"]],
    ["ricerca oggetto senza maiuscole", { search: "PREVENTIVO" }, ["fromClient"]],
    ["ricerca per indirizzo", { search: "luca@gmail" }, ["unmatched"]],
  ] as const)("filtro %s", async (_label, filter, expected) => {
    const seeded = await seedMailbox();

    const rows = await repo.listEmails({ addresses: [box], ...filter }, { skip: 0, take: 50 });

    expect(rows.map((r) => r.id)).toEqual(expected.map((k) => seeded[k].id));
    expect(await repo.countEmails({ addresses: [box], ...filter })).toBe(expected.length);
  });

  it("riconosce la casella solo come destinatario intero, anche fra più destinatari", async () => {
    const primo = await email({
      direction: "inbound",
      from: "a@x.it",
      to: `${box}, altro@x.it`,
      subject: "Primo di due",
      at: "2026-09-20T08:00:00Z",
    });
    const ultimo = await email({
      direction: "inbound",
      from: "b@x.it",
      to: `altro@x.it, ${box}`,
      subject: "Ultimo di due",
      at: "2026-09-19T08:00:00Z",
    });
    // Un indirizzo che contiene quello della casella non è la casella.
    const somigliante = await email({
      direction: "inbound",
      from: "c@x.it",
      to: `marketing-${box}`,
      subject: "Di un'altra casella",
      at: "2026-09-18T08:00:00Z",
    });

    const rows = await repo.listEmails({ addresses: [box] }, { skip: 0, take: 50 });

    expect(rows.map((r) => r.id)).toEqual([primo.id, ultimo.id]);
    expect(await repo.findEmailInAddresses(somigliante.id, [box])).toBeNull();
  });

  it("pagina con skip e take", async () => {
    const { toLead } = await seedMailbox();

    const rows = await repo.listEmails({ addresses: [box] }, { skip: 1, take: 1 });

    expect(rows.map((r) => r.id)).toEqual([toLead.id]);
  });

  it("apre un'email solo dagli indirizzi della propria casella", async () => {
    const { fromClient, otherMailbox } = await seedMailbox();

    expect((await repo.findEmailInAddresses(fromClient.id, [box]))?.id).toBe(fromClient.id);
    expect(await repo.findEmailInAddresses(otherMailbox.id, [box])).toBeNull();
  });

  it("trova le email senza collegamento della stessa controparte e le collega", async () => {
    const { unmatched, client } = await seedMailbox();
    // Destinatario che contiene l'indirizzo della controparte: è un'altra persona.
    await email({
      direction: "outbound",
      from: box,
      to: "gianluca@gmail.com",
      subject: "Altra persona, indirizzo simile",
      at: "2026-09-21T08:00:00Z",
    });

    const ids = await repo.listUnmatchedIdsByCounterpart([box], "LUCA@gmail.com");
    expect(ids).toEqual([unmatched.id]);

    expect(await repo.setEntity(ids, { clientId: client.id, leadId: null })).toBe(1);
    const linked = await repo.findEmailInAddresses(unmatched.id, [box]);
    expect(linked).toMatchObject({ clientId: client.id, clientName: client.name });

    await repo.setEntity(ids, { clientId: null, leadId: null });
    expect(await repo.findEmailInAddresses(unmatched.id, [box])).toMatchObject({
      clientId: null,
      leadId: null,
    });
  });
});
