import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import { NotFoundError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { searchCommunications as searchGlobal } from "@/modules/search/search.repository";
import { getCommunication, searchCommunications } from "./communication.service";

/**
 * Visibilita' delle email non abbinate su PostgreSQL reale: la lettura per id
 * e la ricerca danno un'email senza cliente ne' lead solo a chi ha una casella
 * ATTIVA con quell'indirizzo (mittente o destinatari), senza bypass per
 * owner e admin. Le email abbinate a un cliente le vedono tutti.
 */

let marker: string;
let userIds: string[] = [];
let accountIds: string[] = [];
let commIds: string[] = [];
let clientIds: string[] = [];

beforeEach(() => {
  marker = `vis${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  userIds = [];
  accountIds = [];
  commIds = [];
  clientIds = [];
});

afterEach(async () => {
  await prisma.communication.deleteMany({ where: { id: { in: commIds } } });
  await prisma.emailAccount.deleteMany({ where: { id: { in: accountIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
});

async function membro(nome: string, role: Role): Promise<AuthUser> {
  const user = await platformDb.user.create({
    data: { name: nome, email: `${nome.toLowerCase()}-${marker}@test.local` },
  });
  userIds.push(user.id);
  await prisma.membership.create({ data: { userId: user.id, role } });
  return { id: user.id, role, isActive: true };
}

async function casella(userId: string, emailAddress: string, deletedAt?: Date) {
  const row = await prisma.emailAccount.create({
    data: { userId, label: "Casella", emailAddress, encryptedPassword: "x", deletedAt: deletedAt ?? null },
  });
  accountIds.push(row.id);
}

async function email(data: { from: string; to: string; word: string; clientId?: string }) {
  const row = await prisma.communication.create({
    data: {
      kind: "email",
      direction: "inbound",
      fromAddress: data.from,
      toAddresses: data.to,
      subject: `Oggetto ${data.word}`,
      body: data.word,
      occurredAt: new Date("2026-09-24T08:00:00Z"),
      clientId: data.clientId ?? null,
    },
  });
  commIds.push(row.id);
  return row;
}

describe("visibilita' delle email non abbinate", () => {
  it("la vede solo chi ha una casella attiva con quell'indirizzo", async () => {
    const m1 = await membro("m1", Role.member);
    const m2 = await membro("m2", Role.owner);
    const boxM1 = `m1-${marker}@test.local`;
    await casella(m1.id, boxM1);
    await casella(m2.id, `m2-${marker}@test.local`);
    const word = `segretissimo${marker}`;
    const privata = await email({ from: "esterno@altro.it", to: boxM1, word });

    // M1 la apre e la trova
    expect((await getCommunication(m1, privata.id)).id).toBe(privata.id);
    expect((await searchCommunications(m1, { q: word })).map((c) => c.id)).toContain(privata.id);

    // M2, anche se owner: 404 per id, assente dalla ricerca
    await expect(getCommunication(m2, privata.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await searchCommunications(m2, { q: word })).toHaveLength(0);

    // ricerca globale: le email non abbinate non compaiono per nessuno
    expect((await searchGlobal(word, 10)).length).toBe(0);
  });

  it("vale anche per il mittente e per un destinatario fra piu' indirizzi", async () => {
    const m1 = await membro("m1", Role.member);
    const m2 = await membro("m2", Role.admin);
    const boxM1 = `m1-${marker}@test.local`;
    await casella(m1.id, boxM1);
    const inviata = await email({ from: boxM1, to: "x@altro.it", word: `uscita${marker}` });
    const cc = await email({ from: "x@altro.it", to: `y@altro.it, ${boxM1.toUpperCase()}, z@altro.it`, word: `copia${marker}` });
    expect((await getCommunication(m1, inviata.id)).id).toBe(inviata.id);
    expect((await getCommunication(m1, cc.id)).id).toBe(cc.id);
    await expect(getCommunication(m2, inviata.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getCommunication(m2, cc.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("l'email abbinata a un cliente la vedono entrambi", async () => {
    const m1 = await membro("m1", Role.member);
    const m2 = await membro("m2", Role.owner);
    await casella(m1.id, `m1-${marker}@test.local`);
    const client = await prisma.client.create({ data: { name: `Cliente ${marker}` } });
    clientIds.push(client.id);
    const word = `abbinata${marker}`;
    const row = await email({ from: "anna@cliente.it", to: `m1-${marker}@test.local`, word, clientId: client.id });
    for (const u of [m1, m2]) {
      expect((await getCommunication(u, row.id)).id).toBe(row.id);
      expect((await searchCommunications(u, { q: word })).map((c) => c.id)).toContain(row.id);
    }
    expect((await searchGlobal(word, 10)).length).toBe(1);
  });

  it("una casella scollegata non da' accesso", async () => {
    const m2 = await membro("m2", Role.owner);
    const boxM2 = `m2-${marker}@test.local`;
    await casella(m2.id, boxM2, new Date());
    const word = `scollegata${marker}`;
    const row = await email({ from: "esterno@altro.it", to: boxM2, word });
    await expect(getCommunication(m2, row.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await searchCommunications(m2, { q: word })).toHaveLength(0);
  });

  it("l'account macchina non vede le email non abbinate", async () => {
    const m1 = await membro("m1", Role.member);
    const bot: AuthUser = { ...(await membro("bot", Role.admin)), isServiceAccount: true };
    const boxM1 = `m1-${marker}@test.local`;
    await casella(m1.id, boxM1);
    await casella(bot.id, boxM1);
    const row = await email({ from: "esterno@altro.it", to: boxM1, word: `bot${marker}` });
    await expect(getCommunication(bot, row.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
