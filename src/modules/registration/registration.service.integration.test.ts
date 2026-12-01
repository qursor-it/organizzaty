import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { platformDb } from "@/lib/db";
import { hashToken } from "@/lib/auth/token-hash";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Richiesta di registrazione sul database vero e con lo stub SMTP: risposta uguale per indirizzo nuovo,
 * con account, con invito pendente e oltre i limiti; il lavoro che cambia parte dopo la risposta; il token
 * si salva solo come hash e una nuova richiesta fa morire il link precedente. Le impostazioni della
 * piattaforma, la fascia `team` e l'ambiente si rimettono come erano dopo ogni prova.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

import { requestRegistration } from "./registration.service";

const tag = randomUUID().slice(0, 8);
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
let orgId = "";
let counter = 0;
let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
const originalEnv: Record<string, string | undefined> = {};
const userIds: string[] = [];
// Come after() di Next: il lavoro differito parte solo quando il test lo lascia partire (settle).
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const settle = async () => {
  await Promise.all(jobs.splice(0).map((work) => work()));
};

const ipOf = () => `zinteg-reg-${tag}-${counter++}`;
const emailOf = () => `zinteg-reg-${tag}-${counter++}@test.local`;
const body = (email: string, over: Record<string, unknown> = {}) => ({
  name: "Mario Rossi",
  email,
  organizationName: "Acme",
  invoicingMode: "azienda",
  acceptTerms: "on",
  ...over,
});
const request = (email: string, over: Record<string, unknown> = {}, ip = ipOf()) =>
  requestRegistration({ ...body(email, over), ip }, defer);

function mails(): string[] {
  return readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="));
}
const mailsTo = (email: string) => mails().filter((m) => m.includes(email));
const tokenIn = (eml: string) => /registrati\/conferma\/([\w-]{43})/.exec(eml)![1]!;
const rows = (email: string) => platformDb.pendingRegistration.findMany({ where: { email } });
const inFuture = () => new Date(Date.now() + 86_400_000);

async function seedUser(email: string, extra: Record<string, unknown> = {}) {
  const id = `u-zinteg-reg-${randomUUID()}`;
  await platformDb.user.create({ data: { id, name: "Esistente", email, passwordHash: "x", ...extra } });
  userIds.push(id);
  return id;
}

async function seedInvitation(email: string, extra: Record<string, unknown> = {}) {
  await platformDb.invitation.create({
    data: { organizationId: orgId, name: "Invitato", invitedById: "nessuno", email, tokenHash: hashToken(randomUUID()), expiresAt: inFuture(), ...extra },
  });
}

beforeAll(async () => {
  originalRow = (await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } })) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "reg-"));
  stub = await startSmtpStub({ dir });
  vi.spyOn(console, "info").mockImplementation(() => {});
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Reg ${tag}` } })).id;
}, 60_000);

beforeEach(async () => {
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(stub.port),
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.it",
  });
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: false } });
  await platformDb.platformSettings.update({
    where: { id: "platform" },
    data: {
      defaultPlanKey: "team",
      registrationOpen: true,
      registrationDailyCap: 20,
      termsUrl: "https://example.com/termini",
      termsVersion: "2026-10",
      privacyUrl: "https://example.com/privacy",
      privacyVersion: "2026-10",
    },
  });
  // Il contatore sta in Postgres e sopravvive tra le corse: il globale si azzera sempre,
  // gli IP e gli indirizzi sono nuovi a ogni prova (tag casuale) o si azzerano nella prova.
  await rateLimitReset("register:global:day");
});

afterEach(async () => {
  await settle();
  await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: `zinteg-reg-${tag}` } } });
  await platformDb.invitation.deleteMany({ where: { email: { startsWith: `zinteg-reg-${tag}` } } });
  for (const f of readdirSync(dir)) rmSync(join(dir, f));
  const { id, updatedAt, ...rest } = originalRow;
  void id;
  void updatedAt;
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: rest as never });
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: originalTeamProvisional } });
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
  await rateLimitReset("register:global:day");
});

afterAll(async () => {
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("indirizzo nuovo", () => {
  it("una riga con l'hash del token (mai il token in chiaro), una mail, versioni dei testi correnti", async () => {
    const email = emailOf();
    expect(await request(email)).toEqual({ ok: true });
    await settle();
    const [row] = await rows(email);
    expect(row).toMatchObject({ name: "Mario Rossi", organizationName: "Acme", invoicingMode: "azienda", termsVersion: "2026-10", privacyVersion: "2026-10" });
    const sent = mailsTo(email);
    expect(sent).toHaveLength(1);
    const token = tokenIn(sent[0]!);
    expect(row!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row!.expiresAt.getTime() - row!.acceptedAt.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it("la stessa richiesta di nuovo: una sola riga e il vecchio link non vale piu'", async () => {
    const email = emailOf();
    await request(email, { name: "Primo" });
    await settle();
    const first = tokenIn(mailsTo(email)[0]!);
    await request(email, { name: "Secondo", organizationName: "Nuova" });
    await settle();
    const all = await rows(email);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: "Secondo", organizationName: "Nuova" });
    const second = tokenIn(mailsTo(email)[1]!);
    expect(second).not.toBe(first);
    expect(all[0]!.tokenHash).toBe(hashToken(second));
    expect(await platformDb.pendingRegistration.count({ where: { tokenHash: hashToken(first) } })).toBe(0);
  });

  it("l'email in maiuscolo e con spazi vale quella normalizzata", async () => {
    const email = emailOf();
    await request(`  ${email.toUpperCase()} `);
    await settle();
    expect(await rows(email)).toHaveLength(1);
  });
});

describe("indirizzo con account o invito", () => {
  it("con un account: nessuna riga e la mail 'hai gia' un account', senza token", async () => {
    const email = emailOf();
    await seedUser(email, { isActive: false });
    await request(email);
    await settle();
    expect(await rows(email)).toHaveLength(0);
    const sent = mailsTo(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("sola azienda");
    expect(sent[0]).toContain("https://app.example.it/login");
    expect(sent[0]).toContain("https://app.example.it/password-dimenticata");
    expect(sent[0]).not.toContain("registrati/conferma");
  });

  it("con un invito pendente non scaduto: nessuna riga e la mail dell'invito; scaduto o accettato non conta", async () => {
    const pendingEmail = emailOf();
    const expiredEmail = emailOf();
    const acceptedEmail = emailOf();
    await seedInvitation(pendingEmail);
    await seedInvitation(expiredEmail, { expiresAt: new Date(Date.now() - 1000) });
    await seedInvitation(acceptedEmail, { status: "accepted" });
    for (const e of [pendingEmail, expiredEmail, acceptedEmail]) await request(e);
    await settle();
    expect(await rows(pendingEmail)).toHaveLength(0);
    expect(mailsTo(pendingEmail)).toHaveLength(1);
    expect(mailsTo(pendingEmail)[0]).toContain("invito in sospeso");
    expect(await rows(expiredEmail)).toHaveLength(1);
    expect(await rows(acceptedEmail)).toHaveLength(1);
  });
});

describe("risposta neutra", () => {
  it("stessa risposta nei tre casi e il lavoro che cambia non e' ancora partito quando risponde", async () => {
    const fresh = emailOf();
    const withAccount = emailOf();
    const withInvite = emailOf();
    await seedUser(withAccount);
    await seedInvitation(withInvite);
    const answers = [];
    for (const e of [fresh, withAccount, withInvite]) answers.push(await request(e));
    expect(answers).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    // Prima del lavoro differito non c'e' ne' una riga ne' una mail, in nessuno dei tre casi.
    expect(await platformDb.pendingRegistration.count({ where: { email: { startsWith: `zinteg-reg-${tag}` } } })).toBe(0);
    expect(mails().filter((m) => m.includes(`zinteg-reg-${tag}`))).toHaveLength(0);
    await settle();
    expect(mails().filter((m) => m.includes(`zinteg-reg-${tag}`))).toHaveLength(3);
  });

  it("oltre i limiti (IP, email, globale) e con invito pendente: stessa risposta e niente scritto prima del lavoro differito", async () => {
    const ip = ipOf();
    await rateLimitReset(`register:ip:${ip}`);
    for (let i = 0; i < 10; i++) await request(emailOf(), {}, ip);
    await settle();
    for (const f of readdirSync(dir)) rmSync(join(dir, f));
    await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: `zinteg-reg-${tag}` } } });

    const overIp = emailOf();
    const overEmail = emailOf();
    for (let i = 0; i < 3; i++) await request(overEmail);
    await settle();
    for (const f of readdirSync(dir)) rmSync(join(dir, f));
    await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: `zinteg-reg-${tag}` } } });
    const withInvite = emailOf();
    await seedInvitation(withInvite);

    // Globale: tetto 1 (limite 3), contatore portato al limite prima delle richieste da provare.
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 1 } });
    for (let i = 0; i < 3; i++) await request(emailOf());
    await settle();
    for (const f of readdirSync(dir)) rmSync(join(dir, f));
    await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: `zinteg-reg-${tag}` } } });
    const overGlobal = emailOf();

    // Per ultima la richiesta con invito pendente: e' l'unica che dopo il differito manda una mail.
    // Il globale e' gia' al limite, quindi anche lei e' oltre: si prova con un tetto alto sull'ultimo giro.
    const answers = [await request(overIp, {}, ip), await request(overEmail), await request(overGlobal)];
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 20 } });
    answers.push(await request(withInvite));

    expect(answers).toEqual(Array(4).fill({ ok: true }));
    expect(await platformDb.pendingRegistration.count({ where: { email: { startsWith: `zinteg-reg-${tag}` } } })).toBe(0);
    expect(mails()).toHaveLength(0);
    await settle();
    // Dopo il lavoro differito: solo l'invito pendente manda una mail; gli altri tre non fanno nulla.
    expect(mails()).toHaveLength(1);
    expect(mails()[0]).toContain("invito in sospeso");
    expect(await platformDb.pendingRegistration.count({ where: { email: { in: [overIp, overEmail, overGlobal] } } })).toBe(0);
    await rateLimitReset(`register:ip:${ip}`);
  });

  it("controllo di massima sui tempi (non una prova): indirizzo nuovo e indirizzo con account rispondono in tempi vicini", async () => {
    const withAccount = emailOf();
    await seedUser(withAccount);
    const time = async (email: string) => {
      const t = performance.now();
      await request(email);
      return performance.now() - t;
    };
    const fresh: number[] = [];
    const existing: number[] = [];
    for (let i = 0; i < 5; i++) {
      fresh.push(await time(emailOf()));
      await rateLimitReset(`register:email:${withAccount}`);
      existing.push(await time(withAccount));
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    expect(Math.abs(median(fresh) - median(existing))).toBeLessThan(150);
  });
});

describe("limiti", () => {
  it("per email: la 4a richiesta in un'ora non manda nulla ma risponde uguale", async () => {
    const email = emailOf();
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await request(email));
    await settle();
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    expect(mailsTo(email)).toHaveLength(3);
  });

  it("per IP: l'11a richiesta dallo stesso IP non manda nulla", async () => {
    const ip = ipOf();
    await rateLimitReset(`register:ip:${ip}`);
    const emails = Array.from({ length: 11 }, emailOf);
    const answers = [];
    for (const e of emails) answers.push(await request(e, {}, ip));
    await settle();
    expect(answers).toEqual(Array(11).fill({ ok: true }));
    expect(await platformDb.pendingRegistration.count({ where: { email: { in: emails } } })).toBe(10);
    await rateLimitReset(`register:ip:${ip}`);
  });

  it("globale: oltre tre volte il tetto giornaliero non parte piu' nulla", async () => {
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 1 } });
    const emails = Array.from({ length: 4 }, emailOf);
    const answers = [];
    for (const e of emails) answers.push(await request(e));
    await settle();
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    expect(await platformDb.pendingRegistration.count({ where: { email: { in: emails } } })).toBe(3);
  });

  it("oltre il limite per IP o per email il contatore globale non cresce", async () => {
    const globalCount = async () =>
      Number((await platformDb.$queryRaw<{ count: number }[]>`SELECT "count" FROM "RateLimitBucket" WHERE "key" = 'register:global:day'`)[0]?.count ?? 0);
    const ip = ipOf();
    await rateLimitReset(`register:ip:${ip}`);
    for (let i = 0; i < 10; i++) await request(emailOf(), {}, ip);
    const afterTen = await globalCount();
    expect(afterTen).toBe(10);
    for (let i = 0; i < 5; i++) await request(emailOf(), {}, ip);
    expect(await globalCount()).toBe(afterTen);
    const email = emailOf();
    for (let i = 0; i < 3; i++) await request(email);
    const afterThree = await globalCount();
    for (let i = 0; i < 5; i++) await request(email);
    expect(await globalCount()).toBe(afterThree);
    await settle();
    await rateLimitReset(`register:ip:${ip}`);
  });

  it("per IP al giorno: oltre 20 richieste dello stesso IP non partono piu' e il globale non cresce", async () => {
    const globalCount = async () =>
      Number((await platformDb.$queryRaw<{ count: number }[]>`SELECT "count" FROM "RateLimitBucket" WHERE "key" = 'register:global:day'`)[0]?.count ?? 0);
    const ip = ipOf();
    await rateLimitReset(`register:ip:${ip}`);
    await rateLimitReset(`register:ip:day:${ip}`);
    // Contatore del giorno portato al limite; quello dell'ora e' ancora pulito, quindi e' il giorno a fermare.
    for (let i = 0; i < 20; i++) await rateLimit(`register:ip:day:${ip}`, 20, 24 * 3_600_000);
    const before = await globalCount();
    const email = emailOf();
    expect(await request(email, {}, ip)).toEqual({ ok: true });
    await settle();
    expect(await rows(email)).toHaveLength(0);
    expect(await globalCount()).toBe(before);
    await rateLimitReset(`register:ip:${ip}`);
    await rateLimitReset(`register:ip:day:${ip}`);
  });

  it("globale esaurito: risposta neutra, nessuna riga e, una volta al giorno, la riga registration.requests_cap_reached", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await rateLimitReset(`registration-requests-cap-logged:${day}`);
    const signalRows = () => platformDb.platformAuditLog.count({ where: { action: "registration.requests_cap_reached" } });
    const before = await signalRows();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 1 } });
    const emails = Array.from({ length: 6 }, emailOf);
    const answers = [];
    for (const e of emails) answers.push(await request(e));
    await settle();
    expect(answers).toEqual(Array(6).fill({ ok: true }));
    expect(await platformDb.pendingRegistration.count({ where: { email: { in: emails } } })).toBe(3);
    // Tre richieste oltre il globale (tetto 1, limite 3): una sola riga, di sistema, senza indirizzi.
    expect(await signalRows()).toBe(before + 1);
    const row = await platformDb.platformAuditLog.findFirstOrThrow({ where: { action: "registration.requests_cap_reached" }, orderBy: { createdAt: "desc" } });
    expect(row.actorUserId).toBeNull();
    expect(JSON.stringify(row)).not.toContain("@");
    await rateLimitReset(`registration-requests-cap-logged:${day}`);
  });

  it("anche oltre un limite si fanno le stesse ricerche: l'indirizzo con account resta senza riga", async () => {
    const email = emailOf();
    await seedUser(email);
    for (let i = 0; i < 4; i++) await request(email);
    await settle();
    expect(await rows(email)).toHaveLength(0);
    expect(mailsTo(email)).toHaveLength(3);
  });
});

describe("chiuso e non valido", () => {
  it("interruttore spento: closed e nessuna riga", async () => {
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationOpen: false } });
    const email = emailOf();
    expect(await request(email)).toEqual({ ok: false, reason: "closed" });
    await settle();
    expect(await rows(email)).toHaveLength(0);
    expect(mailsTo(email)).toHaveLength(0);
  });

  it("senza SMTP il servizio chiude comunque, anche con l'interruttore acceso", async () => {
    delete process.env.SMTP_HOST;
    const email = emailOf();
    expect(await request(email)).toEqual({ ok: false, reason: "closed" });
    expect(await rows(email)).toHaveLength(0);
  });

  it("campi sbagliati o casella non spuntata: invalid, uguale per qualunque indirizzo, nessuna riga", async () => {
    const withAccount = emailOf();
    await seedUser(withAccount);
    const a = await request(emailOf(), { acceptTerms: undefined });
    const b = await request(withAccount, { acceptTerms: undefined });
    const c = await request(emailOf(), { name: "Visita https://truffa.example" });
    expect(a).toEqual({ ok: false, reason: "invalid" });
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    await settle();
    expect(await platformDb.pendingRegistration.count({ where: { email: { startsWith: `zinteg-reg-${tag}` } } })).toBe(0);
    expect(mails()).toHaveLength(0);
  });

  it("CAPTCHA acceso: oltre 30 verifiche all'ora per IP non si chiama piu' il provider, e i contatori della registrazione non si consumano", async () => {
    const ip = ipOf();
    await rateLimitReset(`register:captcha:ip:${ip}`);
    await rateLimitReset(`register:ip:${ip}`);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("CAPTCHA_PROVIDER", "turnstile");
    vi.stubEnv("CAPTCHA_SITE_KEY", "sito");
    vi.stubEnv("CAPTCHA_SECRET_KEY", "segreta");
    try {
      for (let i = 0; i < 30; i++) {
        expect(await request(emailOf(), { captchaToken: "cattivo" }, ip)).toEqual({ ok: false, reason: "captcha" });
      }
      expect(fetchMock).toHaveBeenCalledTimes(30);
      expect(await request(emailOf(), { captchaToken: "cattivo" }, ip)).toEqual({ ok: false, reason: "captcha" });
      expect(fetchMock).toHaveBeenCalledTimes(30);
      // Il contatore della registrazione per questo IP non e' stato toccato: dopo il reset del CAPTCHA passa.
      await rateLimitReset(`register:captcha:ip:${ip}`);
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
      expect(await request(emailOf(), { captchaToken: "buono" }, ip)).toEqual({ ok: true });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await rateLimitReset(`register:captcha:ip:${ip}`);
    }
  });
});
