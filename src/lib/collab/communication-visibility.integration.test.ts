import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { signCollabTicket } from "@/lib/auth/session";
import { platformDb } from "@/lib/db";
import { onAuthenticate } from "../../../services/collab/hooks";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Il corpo di un'email non abbinata (`communication:<id>:body`) si apre nel
 * collab solo a chi ha una casella attiva con quell'indirizzo: M2 owner no,
 * M1 si'. Un'email abbinata a un cliente la apre chi ha i permessi di oggi.
 */
const SECRET = "zinteg-collab-comm-0123456789";
let previousSecret: string | undefined;
beforeAll(() => {
  previousSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = SECRET;
});
afterAll(() => {
  if (previousSecret === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = previousSecret;
});

let orgId: string;
const userIds: string[] = [];
const commIds: string[] = [];
const clientIds: string[] = [];

afterEach(async () => {
  await platformDb.communication.deleteMany({ where: { id: { in: commIds } } });
  await platformDb.emailAccount.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.client.deleteMany({ where: { id: { in: clientIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  userIds.length = commIds.length = clientIds.length = 0;
});

async function membro(nome: string, role: Role, isServiceAccount = false) {
  const user = await platformDb.user.create({
    data: {
      name: `ZIntegTest ${nome}`,
      email: `zinteg.comm.${nome.toLowerCase()}.${randomUUID()}@test.local`,
      isServiceAccount,
      memberships: { create: { organizationId: orgId, role } },
    },
  });
  userIds.push(user.id);
  return user.id;
}

async function scenario() {
  orgId = (await createTestOrganization({ data: { name: "ZIntegTest CollabComm" } })).id;
  const m1 = await membro("m1", Role.member);
  const m2 = await membro("m2", Role.owner);
  const bot = await membro("bot", Role.admin, true);
  const box = `m1-${randomUUID()}@test.local`;
  await platformDb.emailAccount.create({
    data: { organizationId: orgId, userId: m1, label: "c", emailAddress: box, encryptedPassword: "x" },
  });
  // M1 ha modulo comunicazioni in scrittura sull'azienda: il ruolo member lo ha di default? Si
  // verifica con la casella di M1 soltanto, M2 e' owner.
  const make = async (clientId?: string) => {
    const row = await platformDb.communication.create({
      data: {
        organizationId: orgId,
        kind: "email",
        direction: "inbound",
        fromAddress: "esterno@altro.it",
        toAddresses: box,
        body: "<p>x</p>",
        occurredAt: new Date(),
        clientId: clientId ?? null,
      },
    });
    commIds.push(row.id);
    return row.id;
  };
  return { m1, m2, bot, make };
}

const apri = (userId: string, id: string) =>
  onAuthenticate({
    documentName: `communication:${id}:body`,
    token: signCollabTicket({ userId, organizationId: orgId, exp: Date.now() + 60_000 }, SECRET),
    connectionConfig: { readOnly: false },
  } as unknown as Parameters<typeof onAuthenticate>[0]);

describe("collab: email non abbinata", () => {
  it("M2 owner non la apre (stesso messaggio del documento assente), M1 si'", async () => {
    const { m1, m2, make } = await scenario();
    const id = await make();
    await expect(apri(m2, id)).rejects.toThrow(/Entità non trovata/);
    const aperta = await apri(m1, id);
    expect(aperta.user.id).toBe(m1);
  });

  it("l'account macchina non la apre", async () => {
    const { bot, make } = await scenario();
    await expect(apri(bot, await make())).rejects.toThrow(/Entità non trovata/);
  });

  it("abbinata a un cliente: la apre chi ha i permessi di oggi", async () => {
    const { m1, m2, make } = await scenario();
    const client = await platformDb.client.create({ data: { organizationId: orgId, name: "ZIntegTest cliente" } });
    clientIds.push(client.id);
    const id = await make(client.id);
    expect((await apri(m2, id)).user.id).toBe(m2);
    expect((await apri(m1, id)).user.id).toBe(m1);
  });
});
