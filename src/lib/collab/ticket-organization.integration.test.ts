import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { signCollabTicket, signSession } from "@/lib/auth/session";
import { platformDb } from "@/lib/db";
import { onAuthenticate } from "../../../services/collab/hooks";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Il confine del collab (A4, task 2): un ticket di B non apre un documento di A,
 * nemmeno se l'utente conosce l'id e ha il permesso di lettura sul modulo in B.
 * Il rifiuto per un documento di un'altra azienda ha lo stesso messaggio di un
 * documento che non esiste: nessun oracolo di esistenza.
 */
const SECRET = "zinteg-collab-secret-0123456789";
let previousSecret: string | undefined;

beforeAll(() => {
  previousSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = SECRET;
});
afterAll(() => {
  if (previousSecret === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = previousSecret;
});

const orgIds: string[] = [];
const userIds: string[] = [];
const noteIds: string[] = [];

afterEach(async () => {
  await platformDb.note.deleteMany({ where: { id: { in: noteIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  noteIds.length = 0;
  userIds.length = 0;
  orgIds.length = 0;
});

async function azienda(nome: string) {
  const org = await createTestOrganization({ data: { name: `ZIntegTest Collab ${nome}` } });
  orgIds.push(org.id);
  return org.id;
}

async function owner(organizationIds: string[], nome: string) {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.collab.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      memberships: { create: organizationIds.map((organizationId) => ({ organizationId, role: Role.owner })) },
    },
  });
  userIds.push(user.id);
  return user.id;
}

async function notaPubblica(organizationId: string, authorId: string) {
  const note = await platformDb.note.create({
    data: { organizationId, authorId, title: "ZIntegTest nota", content: "<p>x</p>", isPublic: true },
  });
  noteIds.push(note.id);
  return note.id;
}

const ticket = (userId: string, organizationId: string) =>
  signCollabTicket({ userId, organizationId, exp: Date.now() + 60_000 }, SECRET);

const apri = (documentName: string, token: string) =>
  onAuthenticate({
    documentName,
    token,
    connectionConfig: { readOnly: false },
  } as unknown as Parameters<typeof onAuthenticate>[0]);

const CUID_INESISTENTE = "cmudtvqtf0000p4twinbaqyz5";

describe("onAuthenticate con l'azienda del ticket", () => {
  it("ticket e documento della stessa azienda: si apre", async () => {
    const a = await azienda("A");
    const ownerA = await owner([a], "OwnerA");
    const nota = await notaPubblica(a, ownerA);

    const result = await apri(`note:${nota}`, ticket(ownerA, a));

    expect(result.user.id).toBe(ownerA);
    expect(result.canEdit).toBe(true);
    expect(result.organizationId).toBe(a);
  });

  it("ticket di B su un documento di A: rifiutato, con il messaggio del documento inesistente", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerA = await owner([a], "OwnerA");
    const ownerB = await owner([b], "OwnerB");
    const nota = await notaPubblica(a, ownerA);

    const daB = apri(`note:${nota}`, ticket(ownerB, b));
    await expect(daB).rejects.toThrow(/Entità non trovata/);

    const inesistente = await apri(`note:${CUID_INESISTENTE}`, ticket(ownerB, b)).catch((e: Error) => e.message);
    const dellAltra = await apri(`note:${nota}`, ticket(ownerB, b)).catch((e: Error) => e.message);
    expect(typeof dellAltra).toBe("string");
    expect((dellAltra as string).replace(nota, "X")).toBe((inesistente as string).replace(CUID_INESISTENTE, "X"));
  });

  it("ticket falsificato: azienda di A, utente che è solo di B", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const ownerA = await owner([a], "OwnerA");
    const ownerB = await owner([b], "OwnerB");
    const nota = await notaPubblica(a, ownerA);

    await expect(apri(`note:${nota}`, ticket(ownerB, a))).rejects.toThrow(/Ticket non valido/);
  });

  it("ticket nel formato vecchio, senza azienda: rifiutato", async () => {
    const a = await azienda("A");
    const ownerA = await owner([a], "OwnerA");
    const nota = await notaPubblica(a, ownerA);
    const vecchio = signSession({ userId: ownerA, exp: Date.now() + 60_000 }, SECRET);

    await expect(apri(`note:${nota}`, vecchio)).rejects.toThrow(/Ticket non valido/);
  });

  it("un utente in due aziende apre solo i documenti dell'azienda del suo ticket", async () => {
    const a = await azienda("A");
    const b = await azienda("B");
    const doppio = await owner([a, b], "Doppio");
    const notaA = await notaPubblica(a, doppio);

    await expect(apri(`note:${notaA}`, ticket(doppio, b))).rejects.toThrow(/Entità non trovata/);
    expect((await apri(`note:${notaA}`, ticket(doppio, a))).organizationId).toBe(a);
  });
});
