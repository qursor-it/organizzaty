import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/auth/password";
import { hashToken } from "@/lib/auth/token-hash";
import { disconnectDb, platformDb } from "@/lib/db";
import { encryptSecret } from "@/lib/auth/totp";
import { codeFor } from "@/tests/integration/totp";
// Lo storage e' guasto: l'evento del registro resta in coda (la scrittura immediata e' best effort).
vi.mock("@/lib/storage", () => ({
  createStorageProvider: () => ({
    put: async () => {
      throw new Error("storage guasto");
    },
  }),
}));
import { legalProofHmac } from "./legal-proof";
import { rateLimitReset } from "@/lib/rate-limit";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import {
  confirmAccountErasure,
  peekAccountErasure,
  requestAccountErasure,
  setAccountErasureNotifier,
} from "./account-erasure.service";

/**
 * Cancellazione dell'account per chi non ha aziende, sul database vero (C2, task 15a): forma e disegno dei
 * contatori uguali per ogni indirizzo, un solo link valido, uso singolo, password, esclusi, LegalAcceptance staccate.
 */
const tag = randomUUID().slice(0, 8);
const prefix = `zinteg-ae-${tag}`;
const PASSWORD = "Password-Giusta-123";
const OLD_KEY = process.env.EMAIL_ENCRYPTION_KEY;
const OLD_URL = process.env.APP_URL;
let orgId = "";
let counter = 0;
let passwordHash = "";
const userIds: string[] = [];
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const settle = async () => {
  await Promise.all(jobs.splice(0).map((work) => work()));
};
const sent = { link: [] as Array<{ to: string; url: string }>, leave: [] as string[], erased: [] as string[] };

const ipOf = () => `${prefix}-ip${counter++}`;
const emailOf = (label = "x") => `${prefix}-${label}${counter++}@test.local`;
const tokenIn = (url: string) => /cancella-account\/([\w-]{43})/.exec(url)![1]!;

async function seedUser(opts: { member?: boolean; password?: boolean; admin?: boolean; machine?: boolean; erased?: boolean } = {}) {
  const email = emailOf("u");
  const user = await platformDb.user.create({
    data: {
      name: "Mario Rossi",
      email,
      passwordHash: opts.password === false ? null : passwordHash,
      isServiceAccount: !!opts.machine,
      erasedAt: opts.erased ? new Date() : null,
      deletedAt: opts.erased ? new Date() : null,
      ...(opts.member ? { memberships: { create: { organizationId: orgId, role: Role.member } } } : {}),
      ...(opts.admin ? { platformAdmin: { create: { grantedBy: "test" } } } : {}),
    },
  });
  userIds.push(user.id);
  return { id: user.id, email };
}

async function link(email: string): Promise<string> {
  const found = sent.link.filter((m) => m.to === email);
  return tokenIn(found[found.length - 1]!.url);
}

async function buckets(like: string): Promise<Map<string, number>> {
  const rows = await platformDb.$queryRaw<{ key: string; count: number }[]>`SELECT "key", "count" FROM "RateLimitBucket" WHERE "key" LIKE ${like}`;
  return new Map(rows.map((r) => [r.key, Number(r.count)]));
}
function shape(before: Map<string, number>, after: Map<string, number>, address: string, ip: string): string[] {
  const out: string[] = [];
  for (const [key, count] of after) {
    const delta = count - (before.get(key) ?? 0);
    if (delta !== 0) out.push(`${key.split(address).join("<email>").split(ip).join("<ip>")} +${delta}`);
  }
  return out.sort();
}
const tokenCount = (email: string) => platformDb.accountErasureToken.count({ where: { user: { email } } });

beforeAll(async () => {
  process.env.EMAIL_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.APP_URL = "https://app.example.it";
  passwordHash = await hashPassword(PASSWORD);
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest AE ${tag}` } })).id;
  vi.spyOn(console, "info").mockImplementation(() => {});
}, 60_000);

beforeEach(() => {
  setAccountErasureNotifier({
    sendLink: async (to, url) => void sent.link.push({ to: to.email, url }),
    sendLeaveCompany: async (to) => void sent.leave.push(to.email),
    sendErased: async (to) => void sent.erased.push(to.email),
  });
});

afterEach(async () => {
  await settle();
  // Le code create da eraseUser (evento del registro) e dalla conferma (firma): chiavi con l'id utente o con il tag.
  for (const id of userIds) await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: id } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: prefix } } });
  // PlatformAuditLog e' append-only (hub_platform non cancella): le righe di prova hanno id utente opachi e restano.
  setAccountErasureNotifier();
  sent.link.length = sent.leave.length = sent.erased.length = 0;
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`%${prefix}%`}`;
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { organizationId: orgId }] } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: [orgId] } } });
  if (OLD_KEY === undefined) delete process.env.EMAIL_ENCRYPTION_KEY;
  else process.env.EMAIL_ENCRYPTION_KEY = OLD_KEY;
  if (OLD_URL === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = OLD_URL;
  vi.restoreAllMocks();
  await disconnectDb();
});

describe("richiesta", () => {
  it("stessa risposta e stesso disegno dei contatori per senza azienda, con azienda e sconosciuto; niente scritto prima del differito", async () => {
    const free = await seedUser();
    const member = await seedUser({ member: true });
    const unknown = emailOf("ignoto");
    const answers: unknown[] = [];
    const shapes: string[][] = [];
    for (const email of [free.email, member.email, unknown]) {
      const ip = ipOf();
      const before = await buckets("accerase:%");
      answers.push(await requestAccountErasure(email, ip, defer));
      shapes.push(shape(before, await buckets("accerase:%"), email, ip));
    }
    expect(answers).toEqual(Array(3).fill({ ok: true }));
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    expect(shapes[0]).toHaveLength(2);
    // Prima del differito: nessuna riga e nessuna email.
    expect(await tokenCount(free.email)).toBe(0);
    expect(sent.link).toHaveLength(0);
    expect(sent.leave).toHaveLength(0);

    await settle();
    expect(await tokenCount(free.email)).toBe(1);
    expect(sent.link.map((m) => m.to)).toEqual([free.email]);
    // Con azienda: l'email che manda al profilo, nessun link e nessuna riga.
    expect(await tokenCount(member.email)).toBe(0);
    expect(sent.leave).toEqual([member.email]);
    expect(sent.link.some((m) => m.to === member.email)).toBe(false);
  });

  it("oltre i limiti (per indirizzo e per IP) la risposta e' la stessa e non nasce nulla", async () => {
    const free = await seedUser();
    const ip = ipOf();
    const answers: unknown[] = [];
    for (let i = 0; i < 5; i++) answers.push(await requestAccountErasure(free.email, ip, defer));
    expect(answers).toEqual(Array(5).fill({ ok: true }));
    await settle();
    // Per indirizzo: 3 all'ora, poi niente.
    expect(sent.link.filter((m) => m.to === free.email)).toHaveLength(3);

    // Per IP: 10 all'ora.
    const sameIp = ipOf();
    const target = await seedUser();
    for (let i = 0; i < 10; i++) await requestAccountErasure(emailOf("altro"), sameIp, defer);
    expect(await requestAccountErasure(target.email, sameIp, defer)).toEqual({ ok: true });
    await settle();
    expect(await tokenCount(target.email)).toBe(0);
  });

  it("i tempi non distinguono i tre casi (controllo di massima)", async () => {
    const free = await seedUser();
    const member = await seedUser({ member: true });
    const unknown = emailOf("ignoto");
    const medians: number[] = [];
    for (const email of [free.email, member.email, unknown]) {
      const samples: number[] = [];
      for (let i = 0; i < 3; i++) {
        await rateLimitReset(`accerase:email:${email}`);
        const t = performance.now();
        await requestAccountErasure(email, ipOf(), defer);
        samples.push(performance.now() - t);
      }
      medians.push(samples.sort((a, b) => a - b)[1]!);
    }
    expect(Math.max(...medians)).toBeLessThan(Math.max(10 * Math.min(...medians), 50));
  });

  it("un solo link valido alla volta", async () => {
    const free = await seedUser();
    await requestAccountErasure(free.email, ipOf(), defer);
    await settle();
    const first = await link(free.email);
    await requestAccountErasure(free.email, ipOf(), defer);
    await settle();
    const second = await link(free.email);
    expect(second).not.toBe(first);
    expect(await peekAccountErasure(first)).toBe("invalid");
    expect(await peekAccountErasure(second)).toBe("valid");
    expect(await platformDb.accountErasureToken.count({ where: { user: { email: free.email }, usedAt: null } })).toBe(1);
    // Solo l'hash.
    expect(await platformDb.accountErasureToken.count({ where: { tokenHash: second } })).toBe(0);
    expect(await platformDb.accountErasureToken.count({ where: { tokenHash: hashToken(second) } })).toBe(1);
  });

  it("amministratore, account macchina, tombstone e indirizzo non valido non ricevono il link", async () => {
    const admin = await seedUser({ admin: true });
    const machine = await seedUser({ machine: true });
    const tomb = await seedUser({ erased: true });
    for (const email of [admin.email, machine.email, tomb.email, "non-un-indirizzo"]) {
      expect(await requestAccountErasure(email, ipOf(), defer)).toEqual({ ok: true });
    }
    await settle();
    expect(sent.link).toHaveLength(0);
    expect(sent.leave).toHaveLength(0);
    for (const u of [admin, machine, tomb]) expect(await tokenCount(u.email)).toBe(0);
  });
});

describe("link e conferma", () => {
  it("al sesto tentativo sullo stesso link, anche con la password giusta, non cancella", async () => {
    const u = await issued();
    for (let i = 0; i < 5; i++) {
      expect(await confirmAccountErasure({ token: u.token, password: "sbagliata-123" })).toEqual({ ok: false, reason: "wrong_password" });
    }
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(1);
  });

  it("limite per IP sulla conferma: oltre venti tentativi la risposta e' generica", async () => {
    const ip = ipOf();
    for (let i = 0; i < 20; i++) await confirmAccountErasure({ token: "x".repeat(43) + i, ip });
    const u = await issued();
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD, ip })).toEqual({ ok: false, reason: "invalid" });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(1);
  });

  it("con il TOTP attivo serve il codice: mancante o sbagliato non consuma", async () => {
    const u = await issued();
    await platformDb.userTotp.create({ data: { userId: u.id, secretEncrypted: encryptSecret("JBSWY3DPEHPK3PXP"), confirmedAt: new Date() } });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: false, reason: "wrong_code" });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD, code: "000000" })).toEqual({ ok: false, reason: "wrong_code" });
    expect(await peekAccountErasure(u.token)).toBe("valid");
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(1);
  });

  it("con il TOTP attivo il codice giusto conferma e cancella", async () => {
    const u = await issued();
    const secret = "JBSWY3DPEHPK3PXP";
    await platformDb.userTotp.create({ data: { userId: u.id, secretEncrypted: encryptSecret(secret), confirmedAt: new Date() } });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD, code: codeFor(secret) })).toEqual({ ok: true });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(0);
    expect(await platformDb.accountErasureToken.count({ where: { userId: u.id } })).toBe(0);
    await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: u.id } } });
  });

  it("registro di piattaforma con attore null e firma accodata per la cancellazione", async () => {
    const u = await issued();
    const key = `${prefix}/firma-${u.id}.png`;
    await platformDb.userProfile.create({ data: { userId: u.id, firstName: "Mario", signatureStorageKey: key } });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: true });
    const rows = await platformDb.platformAuditLog.findMany({ where: { action: "account.erased", entityId: u.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorEmail).toBeNull();
    expect(rows[0]!.actorUserId).toBeNull();
    expect(JSON.stringify(rows[0])).not.toContain(u.email);
    const ops = await platformDb.pendingStorageOp.findMany({ where: { key } });
    expect(ops.map((o) => o.op)).toEqual(["delete"]);
  });

  async function issued(opts: Parameters<typeof seedUser>[0] = {}) {
    const user = await seedUser(opts);
    await requestAccountErasure(user.email, ipOf(), defer);
    await settle();
    return { ...user, token: await link(user.email) };
  }

  it("il GET (peek) non consuma nulla", async () => {
    const u = await issued();
    expect(await peekAccountErasure(u.token)).toBe("valid");
    expect(await peekAccountErasure(u.token)).toBe("valid");
    expect(await platformDb.accountErasureToken.count({ where: { userId: u.id, usedAt: null } })).toBe(1);
  });

  it("scaduto, usato e inventato: esito generico", async () => {
    const u = await issued();
    await platformDb.accountErasureToken.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await peekAccountErasure(u.token)).toBe("expired");
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: false, reason: "expired" });

    const v = await issued();
    expect(await confirmAccountErasure({ token: v.token, password: PASSWORD })).toEqual({ ok: true });
    expect(await confirmAccountErasure({ token: v.token, password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await peekAccountErasure(v.token)).toBe("invalid");

    expect(await confirmAccountErasure({ token: "x".repeat(43), password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await confirmAccountErasure({ token: 42 })).toEqual({ ok: false, reason: "invalid" });
    expect(await peekAccountErasure("x".repeat(43))).toBe("invalid");
  });

  it("password sbagliata o mancante non consuma il link", async () => {
    const u = await issued();
    expect(await confirmAccountErasure({ token: u.token, password: "sbagliata-123" })).toEqual({ ok: false, reason: "wrong_password" });
    expect(await confirmAccountErasure({ token: u.token })).toEqual({ ok: false, reason: "wrong_password" });
    expect(await peekAccountErasure(u.token)).toBe("valid");
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(1);
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: true });
  });

  it("account senza password: basta il link", async () => {
    const u = await issued({ password: false });
    expect(await confirmAccountErasure({ token: u.token })).toEqual({ ok: true });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(0);
  });

  it("la conferma cancella l'utente, stacca le LegalAcceptance, accoda l'evento e manda l'email", async () => {
    const u = await issued();
    await platformDb.legalAcceptance.create({ data: { userId: u.id, document: "terms", version: "1", acceptedAt: new Date(), source: "registration" } });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: true });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(0);
    expect(await platformDb.accountErasureToken.count({ where: { userId: u.id } })).toBe(0);
    // La prova resta, staccata: lo stesso id utente senza utente, con detachedAt e senza l'email in chiaro.
    const proofs = await platformDb.legalAcceptance.findMany({ where: { userId: u.id } });
    expect(proofs).toHaveLength(1);
    expect(proofs[0]!.detachedAt).not.toBeNull();
    expect(proofs[0]!.retainUntil).not.toBeNull();
    expect(proofs[0]!.emailHmac).toBe(legalProofHmac(u.email).hmac);
    // Evento del registro accodato da eraseUser, senza email.
    const ops = await platformDb.pendingStorageOp.findMany({ where: { key: { contains: u.id } } });
    expect(ops.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(ops.map((o) => o.body))).not.toContain(u.email);
    await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: u.id } } });
    expect(sent.erased).toEqual([u.email]);
  });

  it("se nel frattempo ha un'azienda o e' amministratore, la conferma e' rifiutata e il link resta com'era", async () => {
    const u = await issued();
    await platformDb.membership.create({ data: { userId: u.id, organizationId: orgId, role: Role.member } });
    expect(await confirmAccountErasure({ token: u.token, password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await platformDb.user.count({ where: { id: u.id } })).toBe(1);
    expect(sent.erased).toHaveLength(0);
  });
});
