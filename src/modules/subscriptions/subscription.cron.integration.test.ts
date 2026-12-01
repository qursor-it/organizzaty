import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { currentOrganizationIdOrNull, MissingOrganizationError, withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { flushMailQueue } from "@/modules/mailer/mail-queue";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { invalidateEntitlements } from "./subscription.entitlements";
import { setSubscriptionStatus } from "./subscription.service";

/**
 * Il giro del cron sul database vero. Quattro aziende: A attiva, B con la prova scaduta (bloccata),
 * C in prova a 3 giorni dalla fine con un owner, D bloccata da 90 giorni. La sincronizzazione email e
 * lo storage degli export sono finti; il resto (database, notifiche, rate limit) e' vero.
 * Altre aziende nel database non danno fastidio: ogni controllo guarda solo le righe delle quattro.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const sync = vi.hoisted(() => ({ calls: [] as (string | null)[], throwFor: new Set<string>(), seenContext: [] as boolean[] }));
vi.mock("@/modules/email-accounts/email-account.service", async () => {
  const { currentOrganizationIdOrNull } = await import("@/lib/organization-context");
  return {
    syncAllAccounts: vi.fn(async () => {
      const org = await currentOrganizationIdOrNull();
      sync.calls.push(org);
      if (org && sync.throwFor.has(org)) throw new Error("casella irraggiungibile");
      return [{ accountId: "x", emailAddress: "x@test.local", newEmails: 2, matched: 0, unmatched: 0, errors: [] }];
    }),
  };
});

const storageDir = vi.hoisted(() => ({ value: "" }));
vi.mock("@/lib/storage", async () => {
  const { LocalFileStorageProvider } = await import("@/lib/storage/local");
  return { createStorageProvider: () => new LocalFileStorageProvider(storageDir.value) };
});

import { runCronTick } from "./subscription.cron";

const DAY = 86_400_000;
const ownerId = "u-zinteg-cron-owner";
let A = "";
let B = "";
let C = "";
let D = "";
let tmp = "";
let mailDir = "";
let smtp: Awaited<ReturnType<typeof startSmtpStub>> | null = null;
const savedEnv = { ...process.env };
/** Le email arrivate allo stub per l'owner di C (il corpo ha le righe spezzate in quoted-printable: si guarda l'intestazione). */
const mailsToOwner = () =>
  readdirSync(mailDir)
    .filter((f) => f.endsWith(".eml"))
    .map((f) => readFileSync(path.join(mailDir, f), "utf8"))
    .filter((m) => /^To:.*u-zinteg-cron-owner@test\.local/im.test(m));
const mine = () => [A, B, C, D];
const stepOf = (r: Awaited<ReturnType<typeof runCronTick>>, name: string) => {
  const s = r.steps.find((x) => x.name === name);
  if (!s) throw new Error(`passo ${name} mancante`);
  return s;
};
const warnings = (org: string) => platformDb.notification.findMany({ where: { organizationId: org, type: "subscription_warning" } });
const myCalls = () => sync.calls.filter((o): o is string => !!o && mine().includes(o));

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "qb-cron-int-"));
  storageDir.value = tmp;
  mailDir = await mkdtemp(path.join(tmpdir(), "qb-cron-mail-"));
  smtp = await startSmtpStub({ dir: mailDir });
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.test",
  });
  const now = Date.now();
  A = (await createTestOrganization({ data: { name: "ZIntegTest Cron A" } })).id;
  B = (await createTestOrganization({ data: { name: "ZIntegTest Cron B" } })).id;
  C = (await createTestOrganization({ data: { name: "ZIntegTest Cron C" } })).id;
  D = (await createTestOrganization({ data: { name: "ZIntegTest Cron D" } })).id;
  await platformDb.subscription.update({ where: { organizationId: B }, data: { status: "trial", trialEndsAt: new Date(now - 2 * DAY) } });
  await platformDb.subscription.update({ where: { organizationId: C }, data: { status: "trial", trialEndsAt: new Date(now + 2.5 * DAY) } });
  await platformDb.subscription.update({ where: { organizationId: D }, data: { status: "trial", trialEndsAt: new Date(now - 90 * DAY) } });
  for (const id of mine()) invalidateEntitlements(id);
  await platformDb.user.upsert({
    where: { id: ownerId },
    create: { id: ownerId, name: "Owner Cron", email: "u-zinteg-cron-owner@test.local" },
    update: {},
  });
  await platformDb.membership.create({ data: { organizationId: C, userId: ownerId, role: Role.owner } });
}, 60_000);

beforeEach(() => {
  sync.calls.length = 0;
  sync.throwFor.clear();
});

afterAll(async () => {
  await platformDb.notification.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: mine() } } });
  await platformDb.membership.deleteMany({ where: { userId: ownerId } });
  await platformDb.user.deleteMany({ where: { id: ownerId } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: mine() } } });
  await deleteTestOrganizations({ where: { id: { in: mine() } } });
  await flushMailQueue();
  await smtp?.close();
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await rm(tmp, { recursive: true, force: true });
  await rm(mailDir, { recursive: true, force: true });
  await disconnectDb();
}, 60_000);

describe("runCronTick", () => {
  it("risponde con i quindici passi, nell'ordine", async () => {
    const r = await runCronTick();
    expect(r.steps.map((s) => s.name)).toEqual([
      "aziende",
      "export-scaduti",
      "importazioni",
      "sync-email",
      "promemoria-attivita",
      "avvisi-prova",
      "aziende-bloccate",
      "avvisi-cancellazione",
      "registrazioni-scadute",
      "rate-limit",
      "file-da-togliere",
      "persone-da-cancellare",
      "prove-legali-scadute",
      "account-senza-azienda",
      "cancellazioni",
    ]);
    expect(stepOf(r, "aziende").ok).toBe(true);
  });

  it("sincronizza le email di A (attiva) e C (prova), non di B e D (bloccate), ciascuna nel suo contesto", async () => {
    const r = await runCronTick();
    expect(stepOf(r, "sync-email").ok).toBe(true);
    expect(myCalls().sort()).toEqual([A, C].sort());
    expect(sync.calls.every((o) => o !== null)).toBe(true);
  });

  it("salta le aziende che hanno spento le email dalle impostazioni", async () => {
    await platformDb.organizationSettings.create({ data: { organizationId: C, disabledModules: ["email_accounts"] } });
    try {
      const r = await runCronTick();
      expect(stepOf(r, "sync-email").ok).toBe(true);
      expect(myCalls()).toEqual([A]);
    } finally {
      await platformDb.organizationSettings.deleteMany({ where: { organizationId: C } });
    }
  });

  it("con EMAIL_SYNC_DISABLED=true il passo salta senza toccare nessuna casella", async () => {
    process.env.EMAIL_SYNC_DISABLED = "true";
    let r;
    try {
      r = await runCronTick();
    } finally {
      delete process.env.EMAIL_SYNC_DISABLED;
    }
    const s = stepOf(r, "sync-email");
    expect(s.ok).toBe(true);
    expect(s.detail).toBe("sincronizzazione email spenta");
    expect(myCalls()).toEqual([]);
  });

  it("l'errore della sincronizzazione di A non ferma C ne' gli altri passi", async () => {
    sync.throwFor.add(A);
    const r = await runCronTick();
    const s = stepOf(r, "sync-email");
    expect(s.ok).toBe(false);
    expect(s.detail).toContain(A);
    expect(s.detail).toContain("casella irraggiungibile");
    expect(myCalls()).toContain(C);
    for (const name of ["export-scaduti", "avvisi-prova", "aziende-bloccate", "registrazioni-scadute", "rate-limit"]) expect(stepOf(r, name).ok).toBe(true);
  });

  it("scade l'export di un'azienda bloccata e ne cancella l'archivio", async () => {
    const storage = new LocalFileStorageProvider(tmp);
    const key = `org/${B}/exports/scaduto.zip`;
    await storage.put(key, Buffer.from("zip"));
    const job = await withOrganization(B, () =>
      prisma.exportJob.create({
        data: { requestedById: ownerId, status: "ready", archiveKey: key, expiresAt: new Date(Date.now() - 3_600_000) },
      }),
    );
    const r = await runCronTick();
    expect(stepOf(r, "export-scaduti").ok).toBe(true);
    const after = await platformDb.exportJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(after.status).toBe("expired");
    expect(after.archiveKey).toBeNull();
    await expect(storage.get(key)).rejects.toThrow();
  });

  it("una prova a 3 giorni dalla fine manda un solo avviso all'owner, anche con due tick; a 1 giorno ne arriva un altro", async () => {
    const first = await runCronTick();
    expect(stepOf(first, "avvisi-prova").ok).toBe(true);
    const afterFirst = await warnings(C);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]).toMatchObject({ userId: ownerId, type: "subscription_warning", entityType: "Subscription" });
    expect(afterFirst[0].title).toContain("3 giorni");
    expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: C } })).lastWarningDays).toBe(3);
    await flushMailQueue();
    expect(mailsToOwner()).toHaveLength(1);
    expect(mailsToOwner()[0]).toContain("Subject:");

    await runCronTick();
    expect(await warnings(C)).toHaveLength(1);
    // Il secondo giro con la stessa soglia non rimanda l'email.
    await flushMailQueue();
    expect(mailsToOwner()).toHaveLength(1);

    // Mancano meno di 24 ore: scatta la soglia di 1 giorno, una volta sola.
    const soon = new Date(Date.now() + 12 * 3_600_000);
    await platformDb.subscription.update({ where: { organizationId: C }, data: { trialEndsAt: soon } });
    invalidateEntitlements(C);
    await runCronTick();
    await runCronTick();
    const all = await warnings(C);
    expect(all).toHaveLength(2);
    expect(all.some((n) => n.title.includes("domani"))).toBe(true);
    // Le altre aziende non ricevono avvisi.
    for (const org of [A, B, D]) expect(await warnings(org)).toHaveLength(0);
  });

  it("due tick insieme mandano un solo avviso", async () => {
    await setSubscriptionStatus(C, { trialEndsAt: new Date(Date.now() + 6.5 * DAY) });
    expect((await platformDb.subscription.findUniqueOrThrow({ where: { organizationId: C } })).lastWarningDays).toBeNull();
    await platformDb.notification.deleteMany({ where: { organizationId: C } });
    const before = mailsToOwner().length;
    await Promise.all([runCronTick(), runCronTick()]);
    expect(await warnings(C)).toHaveLength(1);
    await flushMailQueue();
    expect(mailsToOwner()).toHaveLength(before + 1);
  });

  it("con l'SMTP irraggiungibile la notifica c'e' e il giro finisce ok", async () => {
    await flushMailQueue();
    await smtp?.close();
    smtp = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await setSubscriptionStatus(C, { trialEndsAt: new Date(Date.now() + 2.5 * DAY) });
    await platformDb.notification.deleteMany({ where: { organizationId: C } });
    const before = mailsToOwner().length;
    const r = await runCronTick();
    expect(stepOf(r, "avvisi-prova").ok).toBe(true);
    expect(await warnings(C)).toHaveLength(1);
    await flushMailQueue();
    expect(mailsToOwner()).toHaveLength(before);
    vi.restoreAllMocks();
  });

  it("segnala le aziende bloccate da piu' giorni del limite e non cancella niente", async () => {
    const before = await platformDb.organization.count({ where: { id: { in: mine() } } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r = await runCronTick();
    const s = stepOf(r, "aziende-bloccate");
    expect(s.ok).toBe(true);
    expect(s.detail).toMatch(/nessuna cancellata/);
    expect(warn.mock.calls.some((c) => String(c[0]).includes(D))).toBe(true);
    expect(warn.mock.calls.some((c) => String(c[0]).includes(B))).toBe(false);
    warn.mockRestore();
    expect(await platformDb.organization.count({ where: { id: { in: mine() } } })).toBe(before);
    expect(await platformDb.subscription.count({ where: { organizationId: { in: mine() } } })).toBe(4);
  });

  it("toglie i bucket del rate limit scaduti e lascia quelli vivi", async () => {
    const stale = `zinteg-cron:stale:${Math.random()}`;
    const live = `zinteg-cron:live:${Math.random()}`;
    await platformDb.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "resetAt") VALUES (${stale}, 1, ${Date.now() - 60_000}::bigint), (${live}, 1, ${Date.now() + 600_000}::bigint)`;
    const r = await runCronTick();
    expect(stepOf(r, "rate-limit").ok).toBe(true);
    const left = await platformDb.$queryRaw<{ key: string }[]>`SELECT "key" FROM "RateLimitBucket" WHERE "key" IN (${stale}, ${live})`;
    expect(left.map((x) => x.key)).toEqual([live]);
    await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${live}`;
  });

  it("registrazioni-scadute: toglie le registrazioni scadute da piu' di 7 giorni e lascia le altre", async () => {
    const tag = `zinteg-cron-reg-${Math.random().toString(36).slice(2, 8)}`;
    const mk = (n: string, expiresAt: Date) => ({
      email: `${tag}-${n}@test.local`,
      name: "Persona",
      organizationName: `ZIntegTest ${tag} ${n}`,
      invoicingMode: "azienda" as const,
      tokenHash: `${tag}-${n}`,
      expiresAt,
      termsVersion: "1",
      privacyVersion: "1",
      acceptedAt: new Date(),
    });
    const now = Date.now();
    await platformDb.pendingRegistration.createMany({
      data: [
        mk("vecchia", new Date(now - 8 * DAY)),
        mk("scaduta-da-poco", new Date(now - 6 * DAY)),
        mk("viva", new Date(now + DAY)),
      ],
    });
    try {
      const r = await runCronTick();
      const s = stepOf(r, "registrazioni-scadute");
      expect(s.ok).toBe(true);
      expect(s.detail).toMatch(/^\d+ registrazioni scadute tolte$/);
      expect(Number(s.detail.split(" ")[0])).toBeGreaterThanOrEqual(1);
      const left = await platformDb.pendingRegistration.findMany({ where: { email: { startsWith: tag } }, select: { email: true } });
      expect(left.map((x) => x.email).sort()).toEqual([`${tag}-scaduta-da-poco@test.local`, `${tag}-viva@test.local`].sort());
    } finally {
      await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: tag } } });
    }
  });

  it("registrazioni-scadute: il bordo dei 7 giorni, con un'ora fissa", async () => {
    const tag = `zinteg-cron-edge-${Math.random().toString(36).slice(2, 8)}`;
    const fixed = new Date("2026-10-20T12:00:00Z");
    const mk = (n: string, expiresAt: Date) => ({
      email: `${tag}-${n}@test.local`,
      name: "Persona",
      organizationName: `ZIntegTest ${tag} ${n}`,
      invoicingMode: "azienda" as const,
      tokenHash: `${tag}-${n}`,
      expiresAt,
      termsVersion: "1",
      privacyVersion: "1",
      acceptedAt: new Date(),
    });
    await platformDb.pendingRegistration.createMany({
      data: [
        mk("oltre", new Date(fixed.getTime() - 7 * DAY - 60_000)),
        mk("dentro", new Date(fixed.getTime() - 7 * DAY + 60_000)),
      ],
    });
    try {
      expect(stepOf(await runCronTick(fixed), "registrazioni-scadute").ok).toBe(true);
      const left = await platformDb.pendingRegistration.findMany({ where: { email: { startsWith: tag } }, select: { email: true } });
      expect(left.map((x) => x.email)).toEqual([`${tag}-dentro@test.local`]);
    } finally {
      await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: tag } } });
    }
  });

  it("registrazioni-scadute: con niente da togliere riporta 0 e il giro non fallisce", async () => {
    await platformDb.pendingRegistration.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 7 * DAY) } } });
    const r = await runCronTick();
    const s = stepOf(r, "registrazioni-scadute");
    expect(s).toEqual({ name: "registrazioni-scadute", ok: true, detail: "0 registrazioni scadute tolte" });
  });

  it("i passi globali girano senza contesto d'azienda: una query d'azienda fuori da withOrganization lancia", async () => {
    await expect(prisma.task.count()).rejects.toBeInstanceOf(MissingOrganizationError);
    expect(await currentOrganizationIdOrNull().catch(() => null)).toBeNull();
    // Il giro stesso non ha bisogno di un contesto per partire.
    const r = await runCronTick();
    expect(r.steps.every((s) => s.ok)).toBe(true);
  });
});
