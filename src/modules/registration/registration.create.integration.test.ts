import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Conferma della registrazione sul database vero (con i ruoli veri quando ci sono gli URL): l'account nasce
 * da una transazione sola, la riga di attesa si consuma una volta, il tetto e l'interruttore chiudono senza
 * consumare, l'email si serializza con l'accettazione di un invito, e ogni azienda nuova vede solo se stessa.
 * Impostazioni di piattaforma, fascia `team` e ambiente si rimettono come erano dopo ogni prova.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
// hashPassword vero, ma contato: i test del tetto e dei limiti provano che bcrypt non parte.
const hashing = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/password")>();
  return { ...real, hashPassword: (password: string) => (hashing.calls++, real.hashPassword(password)) };
});

import { acceptInvitationWithPassword } from "@/modules/invitations/invitation.accept";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { login } from "@/modules/users/user.service";
import { confirmRegistration, peekRegistration, resendRegistration } from "./registration.service";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "PasswordSicura123";
/** IP fisso delle conferme: il suo contatore sta in Postgres e sopravvive tra le corse, quindi si azzera a ogni test. */
const IP = "zinteg-conferma-ip";
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
let invitingOrgId = "";
const INVITER_ID = `u-zinteg-regc-inv-${tag}`;
let counter = 0;
let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
const originalEnv: Record<string, string | undefined> = {};
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const settle = async () => {
  await Promise.all(jobs.splice(0).map((work) => work()));
};
const emails: string[] = [];

const emailOf = () => {
  const e = `zinteg-regc-${tag}-${counter++}@test.local`;
  emails.push(e);
  return e;
};
const hours = (n: number) => new Date(Date.now() + n * 3_600_000);

async function seedPending(over: Partial<{ email: string; expiresAt: Date; organizationName: string; name: string }> = {}) {
  const token = generateToken();
  const email = over.email ?? emailOf();
  const row = await platformDb.pendingRegistration.create({
    data: {
      email,
      name: over.name ?? "Persona Nuova",
      organizationName: over.organizationName ?? `ZIntegTest RegC ${tag} ${counter++}`,
      invoicingMode: "azienda",
      tokenHash: hashToken(token),
      expiresAt: over.expiresAt ?? hours(24),
      termsVersion: "2026-10",
      privacyVersion: "2026-11",
      acceptedAt: new Date(),
    },
  });
  return { token, email, row };
}

const accountOf = (email: string) => platformDb.user.findUnique({ where: { email }, include: { memberships: true, profile: true } });

beforeAll(async () => {
  originalRow = (await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } })) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "regc-"));
  stub = await startSmtpStub({ dir });
  vi.spyOn(console, "info").mockImplementation(() => {});
  invitingOrgId = (await createTestOrganization({ data: { name: `ZIntegTest RegC inv ${tag}` } })).id;
  await platformDb.user.create({
    data: {
      id: INVITER_ID,
      name: "Chi invita",
      email: `zinteg-regc-inviter-${tag}@test.local`,
      passwordHash: "x",
      memberships: { create: { organizationId: invitingOrgId, role: "owner" } },
    },
  });
}, 60_000);

beforeEach(async () => {
  await rateLimitReset(`register:confirm:ip:${IP}`);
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
      trialDays: 14,
      registrationOpen: true,
      registrationDailyCap: 1000,
      termsUrl: "https://example.com/termini",
      termsVersion: "2026-10",
      privacyUrl: "https://example.com/privacy",
      privacyVersion: "2026-11",
    },
  });
});

afterEach(async () => {
  await settle();
  const created = await platformDb.user.findMany({ where: { email: { in: emails } }, select: { id: true, memberships: { select: { organizationId: true } } } });
  const orgIds = [...new Set(created.flatMap((u) => u.memberships.map((m) => m.organizationId)))].filter((id) => id !== invitingOrgId);
  await platformDb.pendingRegistration.deleteMany({ where: { email: { in: emails } } });
  await platformDb.invitation.deleteMany({ where: { email: { in: emails } } });
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: created.map((u) => u.id) } } });
  await platformDb.membership.deleteMany({ where: { organizationId: { in: [...orgIds, invitingOrgId] }, user: { email: { in: emails } } } });
  await platformDb.user.deleteMany({ where: { email: { in: emails } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  emails.length = 0;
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
});

afterAll(async () => {
  await platformDb.membership.deleteMany({ where: { userId: INVITER_ID } });
  await platformDb.user.deleteMany({ where: { id: INVITER_ID } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: invitingOrgId } });
  await deleteTestOrganizations({ where: { id: invitingOrgId } });
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  await disconnectDb();
}, 60_000);

describe("creazione dell'account", () => {
  it("azienda, impostazioni, prova, owner, profilo, accettazioni e registro; la riga di attesa sparisce", async () => {
    const { token, email, row } = await seedPending({ organizationName: `ZIntegTest RegC ${tag} Completa` });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: true, email });

    const user = await accountOf(email);
    expect(user).not.toBeNull();
    expect(user!.name).toBe("Persona Nuova");
    expect(user!.profile).not.toBeNull();
    expect(user!.memberships).toHaveLength(1);
    const membership = user!.memberships[0]!;
    expect(membership.role).toBe("owner");
    expect(membership.invoiceCurrentYear).toBe(new Date().getFullYear());

    const org = await platformDb.organization.findUniqueOrThrow({
      where: { id: membership.organizationId },
      include: { settings: true, subscription: { include: { plan: true } } },
    });
    expect(org.name).toBe(row.organizationName);
    expect(org.signupSource).toBe("self_registration");
    expect(org.settings).toMatchObject({ brandName: row.organizationName, invoicingMode: "azienda", invoiceCurrentYear: new Date().getFullYear() });
    expect(org.subscription).toMatchObject({ status: "trial", supportAccessEnabled: false });
    expect(org.subscription!.plan.key).toBe("team");
    const days = (org.subscription!.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);
    invalidateEntitlements(org.id);
    expect(await getEntitlements(org.id)).toMatchObject({ planKey: "team", state: "trial", writable: true });

    const legal = await platformDb.legalAcceptance.findMany({ where: { userId: user!.id }, orderBy: { document: "asc" } });
    expect(legal.map((l) => [l.document, l.version, l.source])).toEqual([
      ["privacy", "2026-11", "registration"],
      ["terms", "2026-10", "registration"],
    ]);
    expect(legal[0]!.acceptedAt.getTime()).toBe(row.acceptedAt.getTime());

    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(0);

    const platformLog = await platformDb.platformAuditLog.findMany({ where: { organizationId: org.id } });
    expect(platformLog).toHaveLength(1);
    expect(platformLog[0]).toMatchObject({ action: "organization.self_registered", actorUserId: null, actorEmail: null, entityType: "Organization", entityId: org.id });
    expect(platformLog[0]!.after).toMatchObject({ source: "self_registration", email, organizationName: row.organizationName });
    expect(JSON.stringify(platformLog)).not.toContain(token);

    const orgLog = await platformDb.auditLog.findMany({ where: { organizationId: org.id } });
    expect(orgLog.map((l) => l.action)).toEqual(["user.registered"]);
    expect(orgLog[0]).toMatchObject({ userId: user!.id, entityId: user!.id });

    // L'utente entra con la password appena scelta e finisce nella sua azienda.
    expect((await login({ email, password: PASSWORD })).organizationId).toBe(org.id);
  });

  it("nessuna password in chiaro: ne' sull'utente ne' nelle righe nuove ne' nei registri", async () => {
    const { token, email } = await seedPending();
    await confirmRegistration({ ip: IP, token, password: PASSWORD });
    const user = (await accountOf(email))!;
    expect(user.passwordHash).toMatch(/^\$2[aby]\$/);
    const orgId = user.memberships[0]!.organizationId;
    const dump = JSON.stringify([
      user,
      await platformDb.organization.findUnique({ where: { id: orgId }, include: { settings: true, subscription: true } }),
      await platformDb.legalAcceptance.findMany({ where: { userId: user.id } }),
      await platformDb.platformAuditLog.findMany({ where: { organizationId: orgId } }),
      await platformDb.auditLog.findMany({ where: { organizationId: orgId } }),
    ]);
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(token);
  });

  it("modalita' professionista: niente anno di fatturazione sull'azienda", async () => {
    const { token, email } = await seedPending();
    await platformDb.pendingRegistration.update({ where: { email }, data: { invoicingMode: "professionista" } });
    await confirmRegistration({ ip: IP, token, password: PASSWORD });
    const orgId = (await accountOf(email))!.memberships[0]!.organizationId;
    expect((await platformDb.organizationSettings.findUniqueOrThrow({ where: { organizationId: orgId } })).invoiceCurrentYear).toBeNull();
  });

  it("due registrazioni di fila e un'azienda esistente: ciascuna vede solo se stessa (hub_app)", async () => {
    const a = await seedPending();
    const b = await seedPending();
    await confirmRegistration({ ip: IP, token: a.token, password: PASSWORD });
    await confirmRegistration({ ip: IP, token: b.token, password: PASSWORD });
    const orgA = (await accountOf(a.email))!.memberships[0]!.organizationId;
    const orgB = (await accountOf(b.email))!.memberships[0]!.organizationId;
    expect(orgA).not.toBe(orgB);
    expect([orgA, orgB]).not.toContain(invitingOrgId);

    for (const [mine, other] of [
      [orgA, orgB],
      [orgB, orgA],
      [invitingOrgId, orgA],
    ] as const) {
      const seen = await withOrganization(mine, async () => ({
        settings: (await prisma.organizationSettings.findMany()).map((s) => s.organizationId),
        memberships: (await prisma.membership.findMany()).map((m) => m.organizationId),
        audit: (await prisma.auditLog.findMany()).map((l) => l.organizationId),
      }));
      expect(seen.settings.every((o) => o === mine)).toBe(true);
      if (mine !== invitingOrgId) expect(seen.settings).toEqual([mine]);
      expect(new Set(seen.memberships)).toEqual(new Set([mine]));
      expect(seen.audit.every((o) => o === mine)).toBe(true);
      expect(seen.audit).not.toContain(other);
    }
    const ownA = await platformDb.membership.findMany({ where: { user: { email: a.email } } });
    expect(ownA.map((m) => m.organizationId)).toEqual([orgA]);
  });
});

describe("uso singolo", () => {
  it("due conferme di fila: un account solo, la seconda dice invalid", async () => {
    const { token, email } = await seedPending();
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: true, email });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await platformDb.user.count({ where: { email } })).toBe(1);
    expect(await platformDb.membership.count({ where: { user: { email } } })).toBe(1);
  });

  it("due conferme insieme: un account e un'azienda soltanto", async () => {
    const orgName = `ZIntegTest RegC ${tag} Gara`;
    const { token, email } = await seedPending({ organizationName: orgName });
    const results = await Promise.all([confirmRegistration({ ip: IP, token, password: PASSWORD }), confirmRegistration({ ip: IP, token, password: PASSWORD })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const failed = results.find((r) => !r.ok);
    expect(failed).toMatchObject({ ok: false });
    expect(["invalid", "email_taken"]).toContain((failed as { reason: string }).reason);
    expect(await platformDb.user.count({ where: { email } })).toBe(1);
    expect(await platformDb.organization.count({ where: { name: orgName } })).toBe(1);
  });

  it("token sconosciuto o non plausibile: invalid", async () => {
    expect(await confirmRegistration({ ip: IP, token: generateToken(), password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await confirmRegistration({ ip: IP, token: 42, password: PASSWORD })).toEqual({ ok: false, reason: "invalid" });
    expect(await peekRegistration("x".repeat(500))).toBe("invalid");
  });

  it("password debole: weak, la riga resta e il link vale ancora", async () => {
    const { token, email } = await seedPending();
    expect(await confirmRegistration({ ip: IP, token, password: "corta" })).toEqual({ ok: false, reason: "weak" });
    expect(await confirmRegistration({ ip: IP, token, password: undefined })).toEqual({ ok: false, reason: "weak" });
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: true, email });
  });
});

describe("scadenza e nuovo link", () => {
  it("scaduto: peek dice expired, confirm dice expired e non crea niente; la riga resta", async () => {
    const { token, email } = await seedPending({ expiresAt: hours(-1) });
    expect(await peekRegistration(token)).toBe("expired");
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "expired" });
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
  });

  it("peek non consuma e non scrive: valido resta valido", async () => {
    const { token, email } = await seedPending();
    const before = await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } });
    expect(await peekRegistration(token)).toBe("valid");
    expect(await peekRegistration(token)).toBe("valid");
    expect(await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } })).toEqual(before);
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
    expect(await peekRegistration(generateToken())).toBe("invalid");
  });

  it("rinvio: solo per un link scaduto; il nuovo token sostituisce il vecchio e arriva una mail", async () => {
    const { token, email } = await seedPending({ expiresAt: hours(-1) });
    expect(await resendRegistration(token, defer)).toEqual({ ok: true });
    await settle();
    const row = await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } });
    expect(row.tokenHash).not.toBe(hashToken(token));
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(await peekRegistration(token)).toBe("invalid");
    const mailed = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="))
      .filter((m) => m.includes(email));
    expect(mailed).toHaveLength(1);
    const fresh = /registrati\/conferma\/([\w-]{43})/.exec(mailed[0]!)![1]!;
    expect(hashToken(fresh)).toBe(row.tokenHash);
    expect(await peekRegistration(fresh)).toBe("valid");
    expect(await confirmRegistration({ ip: IP, token: fresh, password: PASSWORD })).toEqual({ ok: true, email });
  });

  it("rinvio quando nel frattempo l'indirizzo ha un account: parte l'email dell'account esistente, niente nuovo link", async () => {
    const { token, email } = await seedPending({ expiresAt: hours(-1) });
    await platformDb.user.create({ data: { name: "Esistente", email, passwordHash: "x" } });
    const before = await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } });
    expect(await resendRegistration(token, defer)).toEqual({ ok: true });
    await settle();
    expect(await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } })).toEqual(before);
    const mailed = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="))
      .filter((m) => m.includes(email));
    expect(mailed).toHaveLength(1);
    expect(mailed[0]).not.toContain("registrati/conferma");
    expect(mailed[0]).toContain("password-dimenticata");
  });

  it("rinvio con un link ancora valido o sconosciuto: ok:true ma niente cambia e niente parte", async () => {
    const { token, email } = await seedPending();
    const before = await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } });
    expect(await resendRegistration(token, defer)).toEqual({ ok: true });
    expect(await resendRegistration(generateToken(), defer)).toEqual({ ok: true });
    expect(await resendRegistration(undefined, defer)).toEqual({ ok: true });
    await settle();
    expect(await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } })).toEqual(before);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("rinvio: oltre i limiti per email risponde ok:true ma non cambia nulla", async () => {
    const { token, email } = await seedPending({ expiresAt: hours(-1) });
    await rateLimitReset(`register:email:${email}`);
    await rateLimitReset(`register:email:day:${email}`);
    // Le richieste precedenti hanno gia' consumato il limite orario (3): le prime tre passano, la quarta no.
    const { rateLimit } = await import("@/lib/rate-limit");
    for (let i = 0; i < 3; i++) await rateLimit(`register:email:${email}`, 3, 3_600_000);
    expect(await resendRegistration(token, defer)).toEqual({ ok: true });
    await settle();
    expect((await platformDb.pendingRegistration.findUniqueOrThrow({ where: { email } })).tokenHash).toBe(hashToken(token));
    await rateLimitReset(`register:email:${email}`);
    await rateLimitReset(`register:email:day:${email}`);
  });
});

describe("interruttore e tetto", () => {
  it("interruttore spento: closed, riga intatta, niente account", async () => {
    const { token, email } = await seedPending();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationOpen: false } });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "closed" });
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
  });

  it("tetto raggiunto: cap, riga intatta, nessuna azienda; il giorno dopo si completa", async () => {
    const first = await seedPending();
    const second = await seedPending();
    const sources = await platformDb.organization.count({ where: { signupSource: "self_registration", createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: sources + 1 } });

    expect(await confirmRegistration({ ip: IP, token: first.token, password: PASSWORD })).toEqual({ ok: true, email: first.email });
    const orgsBefore = await platformDb.organization.count();
    expect(await confirmRegistration({ ip: IP, token: second.token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    expect(await platformDb.organization.count()).toBe(orgsBefore);
    expect(await platformDb.user.count({ where: { email: second.email } })).toBe(0);
    expect(await platformDb.pendingRegistration.count({ where: { email: second.email } })).toBe(1);
    expect(await peekRegistration(second.token)).toBe("valid");

    // Il giorno dopo (tempo iniettato) le aziende di ieri non contano piu'.
    const tomorrow = new Date(Date.now() + 25 * 3_600_000);
    await platformDb.pendingRegistration.update({ where: { email: second.email }, data: { expiresAt: new Date(Date.now() + 48 * 3_600_000) } });
    expect(await confirmRegistration({ ip: IP, token: second.token, password: PASSWORD, now: tomorrow })).toEqual({ ok: true, email: second.email });
    expect(await platformDb.user.count({ where: { email: second.email } })).toBe(1);
  });

  it("tetto raggiunto: una sola riga registration.cap_reached al giorno, di sistema, fuori dalla transazione annullata", async () => {
    const capRows = () => platformDb.platformAuditLog.count({ where: { action: "registration.cap_reached" } });
    const day = new Date().toISOString().slice(0, 10);
    await rateLimitReset(`registration-cap-logged:${day}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const before = await capRows();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 0 } });
    const a = await seedPending();
    const b = await seedPending();
    expect(await confirmRegistration({ ip: IP, token: a.token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    expect(await confirmRegistration({ ip: IP, token: b.token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    expect(await capRows()).toBe(before + 1);
    const row = await platformDb.platformAuditLog.findFirstOrThrow({ where: { action: "registration.cap_reached" }, orderBy: { createdAt: "desc" } });
    expect(row.actorUserId).toBeNull();
    expect(row.actorEmail).toBeNull();
    expect(JSON.stringify(row)).not.toContain(a.email);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("@");
    await rateLimitReset(`registration-cap-logged:${day}`);
    warn.mockRestore();
  });

  it("tetto a zero: nessuna conferma passa", async () => {
    const { token, email } = await seedPending();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 0 } });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
  });

  it("conferme insieme oltre il tetto: non lo sforano", async () => {
    const pending = await Promise.all([seedPending(), seedPending(), seedPending()]);
    const sources = await platformDb.organization.count({ where: { signupSource: "self_registration", createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: sources + 1 } });
    const results = await Promise.all(pending.map((p) => confirmRegistration({ ip: IP, token: p.token, password: PASSWORD })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "cap")).toHaveLength(2);
    expect(await platformDb.pendingRegistration.count({ where: { email: { in: pending.map((p) => p.email) } } })).toBe(2);
  });
});

describe("una persona, una azienda", () => {
  it("l'email ha gia' un utente (anche disattivato): email_taken, niente azienda, la riga di attesa si toglie", async () => {
    const { token, email } = await seedPending();
    await platformDb.user.create({ data: { name: "Esistente", email, isActive: false } });
    const orgsBefore = await platformDb.organization.count();
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "email_taken" });
    expect(await platformDb.organization.count()).toBe(orgsBefore);
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(0);
  });

  it("l'email ha un invito pendente: email_taken", async () => {
    const { token, email } = await seedPending();
    await platformDb.invitation.create({
      data: { organizationId: invitingOrgId, name: "Invitato", invitedById: "nessuno", email, tokenHash: hashToken(randomUUID()), expiresAt: hours(24) },
    });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "email_taken" });
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
  });

  it("un invito scaduto non blocca la registrazione", async () => {
    const { token, email } = await seedPending();
    await platformDb.invitation.create({
      data: { organizationId: invitingOrgId, name: "Invitato", invitedById: "nessuno", email, tokenHash: hashToken(randomUUID()), expiresAt: hours(-1) },
    });
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: true, email });
  });

  it("registrazione contro accettazione di un invito, in due transazioni insieme: una sola riesce, l'altra email_taken", async () => {
    for (let round = 0; round < 3; round++) {
      const { token, email } = await seedPending();
      const inviteToken = generateToken();
      await platformDb.invitation.create({
        data: { organizationId: invitingOrgId, name: "Invitato", invitedById: INVITER_ID, email, tokenHash: hashToken(inviteToken), expiresAt: hours(24), role: "member" },
      });
      // Prova la serializzazione sull'indirizzo e che mai due account nascano: la registrazione trova l'invito
      // pendente (o l'account gia' creato) e dice email_taken; la gara in cui l'utente nasce dopo i controlli e'
      // provata dal test deterministico che segue.
      const [reg, acc] = await Promise.all([
        confirmRegistration({ ip: IP, token, password: PASSWORD }),
        acceptInvitationWithPassword({ token: inviteToken, password: PASSWORD }),
      ]);
      expect(await platformDb.user.count({ where: { email } })).toBe(1);
      expect(await platformDb.membership.count({ where: { user: { email } } })).toBe(1);
      const regOk = reg.ok;
      const accOk = acc.ok;
      expect(Number(regOk) + Number(accOk)).toBe(1);
      if (!reg.ok) expect(reg.reason).toBe("email_taken");
      if (!acc.ok) expect(acc.state).toBe("email_taken");
      // Mai due aziende per la stessa persona; se ha vinto la registrazione non resta un'azienda orfana.
      if (reg.ok) expect((await accountOf(email))!.memberships[0]!.organizationId).not.toBe(invitingOrgId);
      await settle();
    }
  });
});

describe("utente che nasce dopo i controlli", () => {
  it("un'altra transazione inserisce lo stesso User e non ha ancora fatto commit: la conferma si ferma sull'indice unico e poi dice email_taken, senza lasciare niente", async () => {
    const orgName = `ZIntegTest RegC ${tag} Indice`;
    const { token, email } = await seedPending({ organizationName: orgName });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let inserted!: () => void;
    const holderInserted = new Promise<void>((resolve) => (inserted = resolve));
    // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
    const holder = platformDb.$transaction(
      async (tx) => {
        await tx.user.create({ data: { name: "Arrivato prima", email, passwordHash: "x" } });
        inserted();
        await hold;
      },
      { timeout: 30_000 },
    );
    try {
      // Se l'inserimento del holder fallisce, l'errore esce qui invece di restare in attesa.
      await Promise.race([holderInserted, holder.then(() => Promise.reject(new Error("il holder e' finito prima di inserire")))]);
      let settled = false;
      const confirm = confirmRegistration({ ip: IP, token, password: PASSWORD }).finally(() => (settled = true));
      // La conferma non vede l'utente non ancora confermato: passa i controlli e resta ferma sull'indice unico.
      // Si aspetta che un backend sia davvero in attesa di un lock mentre fa l'INSERT in "User": senza questo il test
      // potrebbe passare senza mai toccare il ramo P2002.
      const deadline = Date.now() + 10_000;
      let waiting = false;
      while (!waiting && Date.now() < deadline) {
        const rows = await platformDb.$queryRaw<{ n: bigint }[]>`
          SELECT count(*)::bigint AS n FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query ILIKE 'INSERT INTO "public"."User"%'`;
        waiting = Number(rows[0]?.n ?? 0) > 0;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (!waiting) throw new Error("Nessun backend in attesa di un lock sull'INSERT in User entro 10 secondi: il ramo P2002 non e' stato esercitato");
      expect(settled).toBe(false);
      release();
      await holder;
      expect(await confirm).toEqual({ ok: false, reason: "email_taken" });
    } finally {
      release();
      await holder.catch(() => {});
    }
    expect(await platformDb.user.count({ where: { email } })).toBe(1);
    expect(await platformDb.organization.count({ where: { name: orgName } })).toBe(0);
    expect(await platformDb.subscription.count({ where: { organization: { name: orgName } } })).toBe(0);
    const user = await platformDb.user.findUniqueOrThrow({ where: { email } });
    expect(await platformDb.legalAcceptance.count({ where: { userId: user.id } })).toBe(0);
    expect(await platformDb.membership.count({ where: { userId: user.id } })).toBe(0);
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(0);
  });
});

describe("nessun utente nasce senza conferma", () => {
  it("la richiesta e le letture non creano utenti: solo la conferma", async () => {
    const { token, email } = await seedPending();
    await peekRegistration(token);
    await resendRegistration(token, defer);
    await settle();
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
  });
  it("tetto raggiunto: la conferma risponde cap senza calcolare bcrypt", async () => {
    const { token } = await seedPending();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 0 } });
    hashing.calls = 0;
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    expect(hashing.calls).toBe(0);
  });
});

describe("limiti della conferma", () => {
  it("lo stesso link valido si riposta 5 volte, la sesta e' too_many e non calcola bcrypt", async () => {
    const { token, email } = await seedPending();
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 0 } });
    for (let i = 0; i < 5; i++) {
      expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "cap" });
    }
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { registrationDailyCap: 1000 } });
    hashing.calls = 0;
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "too_many" });
    expect(hashing.calls).toBe(0);
    expect(await platformDb.user.count({ where: { email } })).toBe(0);
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
  });

  it("per IP: oltre 20 tentativi in 15 minuti ogni link e' too_many, da un altro IP no", async () => {
    const { token, email } = await seedPending();
    for (let i = 0; i < 20; i++) await rateLimit(`register:confirm:ip:${IP}`, 20, 15 * 60 * 1000);
    expect(await confirmRegistration({ ip: IP, token, password: PASSWORD })).toEqual({ ok: false, reason: "too_many" });
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(1);
    const other = `${IP}-altro`;
    await rateLimitReset(`register:confirm:ip:${other}`);
    expect(await confirmRegistration({ ip: other, token, password: PASSWORD })).toEqual({ ok: true, email });
    await rateLimitReset(`register:confirm:ip:${other}`);
  });

  it("un token a caso non crea nessuna chiave: il primo conteggio dopo e' ancora il primo", async () => {
    const token = generateToken();
    await confirmRegistration({ ip: IP, token, password: PASSWORD });
    const key = `register:confirm:${hashToken(token)}`;
    const probe = await rateLimit(key, 1, 15 * 60 * 1000);
    expect(probe.ok).toBe(true);
    await rateLimitReset(key);
  });
});
