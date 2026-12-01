import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { verifyPassword } from "@/lib/auth/password";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Recupero della password sul database vero e con lo stub SMTP: nessun oracolo, token con
 * solo l'hash, una volta sola, un'ora, azienda bloccata, sessioni vecchie chiuse.
 */
const authMock = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/auth", () => ({ auth: authMock.auth, signOut: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

import { getCurrentUser } from "@/lib/auth";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { resolveAuthUserFromTicket } from "../../../services/collab/auth";
import { signCollabTicket } from "@/lib/auth/session";
import { completePasswordReset, peekPasswordReset, requestPasswordReset } from "./password-reset.service";

const tag = randomUUID().slice(0, 8);
let orgId = "";
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
let counter = 0;
const userIds: string[] = [];
const pending: Promise<void>[] = [];
const defer = (work: () => Promise<void>) => void pending.push(work());
const settle = async () => {
  await Promise.all(pending.splice(0));
};

async function seedUser(extra: { isActive?: boolean; deletedAt?: Date; isServiceAccount?: boolean; passwordHash?: string | null; member?: boolean } = {}) {
  const id = `u-zinteg-pwr-${randomUUID()}`;
  const { member = true, ...fields } = extra;
  await platformDb.user.create({
    data: {
      id,
      name: "Mario Rossi",
      email: `${id}@test.local`,
      passwordHash: "vecchio-hash",
      ...fields,
      ...(member ? { memberships: { create: { organizationId: orgId, role: Role.member } } } : {}),
    },
  });
  userIds.push(id);
  return { id, email: `${id}@test.local` };
}

const ipOf = () => `zinteg-${tag}-${counter++}`;
const request = (email: string, ip = ipOf()) => requestPasswordReset({ email, ip }, defer);

/** Le email arrivate allo stub, decodificate dal quoted-printable. */
function mails(): string[] {
  return readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="));
}
const tokenIn = (eml: string) => /reimposta-password\/([\w-]{43})/.exec(eml)![1]!;
function lastTokenTo(email: string): string {
  const found = mails().filter((m) => m.includes(`<${email}>`) || m.includes(email));
  return tokenIn(found[found.length - 1]!);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pwr-"));
  stub = await startSmtpStub({ dir });
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(stub.port));
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_USER", "u");
  vi.stubEnv("SMTP_PASSWORD", "p");
  vi.stubEnv("MAIL_FROM", "noreply@qursor.it");
  vi.stubEnv("APP_URL", "https://app.example.it");
  vi.spyOn(console, "info").mockImplementation(() => {});
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest PwReset ${tag}` } })).id;
}, 60_000);

beforeEach(() => {
  authMock.auth.mockReset();
});

afterEach(async () => {
  await settle();
  await platformDb.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } });
  for (const f of readdirSync(dir)) rmSync(join(dir, f));
});

afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("richiesta: nessun oracolo", () => {
  it("risposta identica per email esistente, inesistente, disattivata, cancellata, senza password e account macchina", async () => {
    const existing = await seedUser();
    const inactive = await seedUser({ isActive: false });
    const deleted = await seedUser({ deletedAt: new Date() });
    const senzaPassword = await seedUser({ passwordHash: null });
    const machine = await seedUser({ isServiceAccount: true });
    const results = await Promise.all(
      [existing.email, `nessuno-${tag}@x.it`, inactive.email, deleted.email, senzaPassword.email, machine.email].map((e) => request(e)),
    );
    await settle();
    for (const r of results) expect(r).toEqual({ ok: true });
    // Un token solo per l'utente valido e per l utente senza password (padrone dell'email: puo' darsi una password).
    const owners = (await platformDb.passwordResetToken.findMany({ select: { userId: true } })).map((t) => t.userId);
    expect(owners.filter((id) => userIds.includes(id)).sort()).toEqual([existing.id, senzaPassword.id].sort());
    expect(mails()).toHaveLength(2);
  });

  it("l'email in maiuscolo e con spazi trova lo stesso utente", async () => {
    const u = await seedUser();
    await request(`  ${u.email.toUpperCase()} `);
    await settle();
    expect(await platformDb.passwordResetToken.count({ where: { userId: u.id } })).toBe(1);
  });

  it("il limite per email: la 4a richiesta in un'ora non manda nulla ma risponde uguale", async () => {
    const u = await seedUser();
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await request(u.email));
    await settle();
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    expect(mails()).toHaveLength(3);
  });

  it("il limite per IP: oltre 10 richieste dallo stesso IP non partono email", async () => {
    const ip = ipOf();
    const users = await Promise.all(Array.from({ length: 11 }, () => seedUser()));
    for (const u of users) expect(await request(u.email, ip)).toEqual({ ok: true });
    await settle();
    expect(mails()).toHaveLength(10);
  });
});

describe("token", () => {
  it("nel database c'e' solo l'hash, mai il token", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    const rows = await platformDb.passwordResetToken.findMany({ where: { userId: u.id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0]!.tokenHash).toBe(hashToken(token));
    expect(rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()).toBeGreaterThan(59 * 60_000);
    expect(rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()).toBeLessThanOrEqual(60 * 60_000 + 5_000);
  });

  it("vale una volta sola; dopo un'ora no", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    expect(await peekPasswordReset(token)).toBe("valid");
    expect(await completePasswordReset({ token, password: "NuovaPassword1" })).toEqual({ ok: true });
    expect(await peekPasswordReset(token)).toBe("invalid");
    expect(await completePasswordReset({ token, password: "AltraPassword2" })).toEqual({ ok: false, reason: "invalid" });
    const after = await platformDb.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(await verifyPassword("NuovaPassword1", after.passwordHash!)).toBe(true);
    expect(after.passwordChangedAt).not.toBeNull();

    const expired = generateToken();
    await platformDb.passwordResetToken.create({
      data: { userId: u.id, tokenHash: hashToken(expired), expiresAt: new Date(Date.now() - 60_000) },
    });
    expect(await peekPasswordReset(expired)).toBe("invalid");
    expect(await completePasswordReset({ token: expired, password: "NuovaPassword1" })).toEqual({ ok: false, reason: "invalid" });
  });

  it("due completamenti insieme: una sola riesce", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    const results = await Promise.all([
      completePasswordReset({ token, password: "NuovaPassword1" }),
      completePasswordReset({ token, password: "NuovaPassword2" }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "invalid" }]);
  });

  it("un nuovo recupero annulla il token precedente", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const first = lastTokenTo(u.email);
    await request(u.email);
    await settle();
    const second = lastTokenTo(u.email);
    expect(second).not.toBe(first);
    expect(await peekPasswordReset(first)).toBe("invalid");
    expect(await peekPasswordReset(second)).toBe("valid");
  });

  it("password debole: weak e il token resta buono", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    expect(await completePasswordReset({ token, password: "corta" })).toEqual({ ok: false, reason: "weak" });
    expect(await peekPasswordReset(token)).toBe("valid");
  });

  it("un utente disattivato dopo la richiesta non puo' piu' reimpostare", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    await platformDb.user.update({ where: { id: u.id }, data: { isActive: false } });
    expect(await completePasswordReset({ token, password: "NuovaPassword1" })).toEqual({ ok: false, reason: "invalid" });
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
  });

  it("l'audit del cambio ha l'azienda dell'utente e nessun segreto", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    const token = lastTokenTo(u.email);
    await completePasswordReset({ token, password: "NuovaPassword1" });
    const logs = await platformDb.auditLog.findMany({ where: { userId: u.id, action: "user.password_reset" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.organizationId).toBe(orgId);
    expect(JSON.stringify(logs)).not.toMatch(new RegExp(`${token}|NuovaPassword1|${hashToken(token)}`));
  });

  it("dopo il cambio arriva l'avviso di sicurezza, senza la password", async () => {
    const u = await seedUser();
    await request(u.email);
    await settle();
    await completePasswordReset({ token: lastTokenTo(u.email), password: "NuovaPassword1" });
    const notice = mails().filter((m) => m.includes(u.email) && /stata cambiata/i.test(m));
    expect(notice).toHaveLength(1);
    expect(notice[0]).not.toContain("NuovaPassword1");
  });

  it("un utente senza azienda reimposta lo stesso, senza audit", async () => {
    const u = await seedUser({ member: false });
    await request(u.email);
    await settle();
    expect(await completePasswordReset({ token: lastTokenTo(u.email), password: "NuovaPassword1" })).toEqual({ ok: true });
    expect(await platformDb.auditLog.count({ where: { userId: u.id } })).toBe(0);
  });
});

describe("azienda bloccata", () => {
  it("il recupero funziona lo stesso", async () => {
    const u = await seedUser();
    const locked = await createTestOrganization({ data: { name: `ZIntegTest PwReset Locked ${tag}` } });
    try {
      await platformDb.subscription.update({
        where: { organizationId: locked.id },
        data: { status: "trial", trialEndsAt: new Date(Date.now() - 86_400_000) },
      });
      invalidateEntitlements(locked.id);
      expect((await getEntitlements(locked.id)).writable).toBe(false);
      await platformDb.membership.deleteMany({ where: { userId: u.id } });
      await platformDb.membership.create({ data: { organizationId: locked.id, userId: u.id, role: Role.owner } });
      await request(u.email);
      await settle();
      expect(await completePasswordReset({ token: lastTokenTo(u.email), password: "NuovaPassword1" })).toEqual({ ok: true });
      expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "user.password_reset" } })).toBe(1);
    } finally {
      await platformDb.auditLog.deleteMany({ where: { organizationId: locked.id } });
      await platformDb.membership.deleteMany({ where: { organizationId: locked.id } });
      await deleteTestOrganizations({ where: { id: locked.id } });
    }
  });
});

describe("sessioni vecchie", () => {
  it("flusso completo: richiesta, email, link, reset; la sessione di prima non vale piu', quella del nuovo login si", async () => {
    const u = await seedUser();
    const loginBefore = Date.now() - 5_000;
    authMock.auth.mockResolvedValue({ user: { id: u.id, organizationId: orgId, issuedAt: loginBefore } });
    expect((await getCurrentUser())?.id).toBe(u.id); // password mai cambiata: vale

    expect(await request(u.email)).toEqual({ ok: true });
    await settle();
    const eml = mails().at(-1)!;
    expect(eml).toContain(u.email);
    expect(eml).toContain("https://app.example.it/reimposta-password/");
    const token = tokenIn(eml);
    expect(await completePasswordReset({ token, password: "NuovaPassword1" })).toEqual({ ok: true });

    expect(await getCurrentUser()).toBeNull(); // sessione nata prima del cambio
    authMock.auth.mockResolvedValue({ user: { id: u.id, organizationId: orgId } });
    expect(await getCurrentUser()).toBeNull(); // sessione senza istante di login: fallisce chiuso
    authMock.auth.mockResolvedValue({ user: { id: u.id, organizationId: orgId, issuedAt: Date.now() + 1_000 } });
    expect((await getCurrentUser())?.id).toBe(u.id); // nuovo login
  });

  it("il ticket del collab nato prima del cambio non vale, quello dopo si", async () => {
    const u = await seedUser();
    const secret = "test-secret-pwr";
    vi.stubEnv("AUTH_SECRET", secret);
    const sign = (iat: number | undefined) =>
      signCollabTicket({ userId: u.id, organizationId: orgId, exp: Date.now() + 60_000, ...(iat === undefined ? {} : { iat }) }, secret);
    expect((await resolveAuthUserFromTicket(sign(Date.now() - 5_000)))?.id).toBe(u.id);
    await platformDb.user.update({ where: { id: u.id }, data: { passwordChangedAt: new Date() } });
    expect(await resolveAuthUserFromTicket(sign(Date.now() - 5_000))).toBeNull();
    expect(await resolveAuthUserFromTicket(sign(undefined))).toBeNull();
    expect((await resolveAuthUserFromTicket(sign(Date.now() + 1_000)))?.id).toBe(u.id);
  });
});
