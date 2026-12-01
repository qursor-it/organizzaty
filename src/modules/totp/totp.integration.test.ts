import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { ConflictError, PermissionDeniedError, RateLimitedError, ValidationError } from "@/lib/errors";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { codeFor, startMailbox, wrongCode, type Mailbox } from "@/tests/integration/totp";
import {
  beginEnrollment,
  confirmEnrollment,
  disableTotp,
  getTotpStatus,
  hasConfirmedTotp,
  regenerateRecoveryCodes,
  verifySecondFactor,
} from "./totp.service";

/**
 * Servizio TOTP sul database vero e con lo stub SMTP: attivazione, riuso del passo, codici di
 * recupero una volta sola (anche in parallelo), blocco dopo gli errori, rigenerazione, e il
 * segreto che non compare in log, audit ed email.
 */

const tag = randomUUID().slice(0, 8);
let orgId = "";
let mailbox: Mailbox;
const userIds: string[] = [];
const logged: string[] = [];

async function seedUser() {
  const id = `u-zinteg-totp-${randomUUID()}`;
  await platformDb.user.create({
    data: {
      id,
      name: "Anna Verdi",
      email: `${id}@test.local`,
      passwordHash: "x",
      memberships: { create: { organizationId: orgId, role: Role.member } },
    },
  });
  userIds.push(id);
  return { id, email: `${id}@test.local` };
}

async function activate() {
  const u = await seedUser();
  const begin = await beginEnrollment(u.id, u.email);
  const { recoveryCodes } = await confirmEnrollment(u.id, codeFor(begin.secret, -1));
  return { ...u, secret: begin.secret, recoveryCodes };
}

const mails = () => mailbox.mails();

beforeAll(async () => {
  vi.stubEnv("EMAIL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  mailbox = await startMailbox();
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Totp ${tag}` } })).id;
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  mailbox.clear();
});

afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await mailbox.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("attivazione", () => {
  it("completa: la riga non confermata non conta, il codice sbagliato non conferma, quello giusto si", async () => {
    const u = await seedUser();
    expect(await hasConfirmedTotp(u.id)).toBe(false);
    const begin = await beginEnrollment(u.id, u.email);
    expect(begin.uri).toContain("otpauth://totp/");
    expect(begin.qrSvg).toContain("<svg");
    expect(await hasConfirmedTotp(u.id)).toBe(false);

    const row = await platformDb.userTotp.findUniqueOrThrow({ where: { userId: u.id } });
    expect(row.secretEncrypted).not.toContain(begin.secret);

    await expect(confirmEnrollment(u.id, wrongCode(begin.secret))).rejects.toBeInstanceOf(ValidationError);
    expect(await hasConfirmedTotp(u.id)).toBe(false);

    const { recoveryCodes } = await confirmEnrollment(u.id, codeFor(begin.secret, -1));
    expect(recoveryCodes).toHaveLength(10);
    for (const c of recoveryCodes) expect(c).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(await hasConfirmedTotp(u.id)).toBe(true);

    const hashes = await platformDb.totpRecoveryCode.findMany({ where: { userId: u.id } });
    expect(hashes).toHaveLength(10);
    for (const h of hashes) expect(recoveryCodes).not.toContain(h.codeHash);

    // L'attivazione non chiude le sessioni.
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    const audit = await platformDb.auditLog.findMany({ where: { userId: u.id, action: "totp.enabled" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.organizationId).toBe(orgId);
    expect(audit[0]!.before).toBeNull();
    expect(audit[0]!.after).toBeNull();
    const notice = mails().filter((m) => m.includes(u.email));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toMatch(/attivato/i);
  });

  it("su un TOTP confermato rifiuta; su una riga non confermata mette un segreto nuovo", async () => {
    const done = await activate();
    await expect(beginEnrollment(done.id, done.email)).rejects.toBeInstanceOf(ConflictError);

    const u = await seedUser();
    const first = await beginEnrollment(u.id, u.email);
    const second = await beginEnrollment(u.id, u.email);
    expect(second.secret).not.toBe(first.secret);
    await expect(confirmEnrollment(u.id, codeFor(first.secret, -1))).rejects.toBeInstanceOf(ValidationError);
    await confirmEnrollment(u.id, codeFor(second.secret, -1));
    expect(await hasConfirmedTotp(u.id)).toBe(true);
  });
});

describe("verifica del secondo fattore", () => {
  it("un passo si accetta una volta sola, anche in due richieste insieme", async () => {
    const u = await activate();
    const code = codeFor(u.secret, 0);
    const results = await Promise.all([verifySecondFactor(u.id, code, "totp"), verifySecondFactor(u.id, code, "totp")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await verifySecondFactor(u.id, code, "totp")).toEqual({ ok: false, reason: "invalid" });
    // Il passo con cui si è confermato non si riusa.
    expect(await verifySecondFactor(u.id, codeFor(u.secret, -1), "totp")).toEqual({ ok: false, reason: "invalid" });
  });

  it("un codice di recupero vale una volta, anche in due richieste insieme", async () => {
    const u = await activate();
    const [a, b] = [u.recoveryCodes[0]!, u.recoveryCodes[1]!];
    const both = await Promise.all([
      verifySecondFactor(u.id, a, "recovery"),
      verifySecondFactor(u.id, a.toLowerCase(), "recovery"),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await verifySecondFactor(u.id, a, "recovery")).toEqual({ ok: false, reason: "invalid" });
    expect(await verifySecondFactor(u.id, b.replace("-", " "), "recovery")).toEqual({ ok: true });
    expect(await verifySecondFactor(u.id, "ZZZZZ-ZZZZZ", "recovery")).toEqual({ ok: false, reason: "invalid" });
  });

  it("un utente senza TOTP confermato non passa", async () => {
    const u = await seedUser();
    const begin = await beginEnrollment(u.id, u.email);
    expect(await verifySecondFactor(u.id, codeFor(begin.secret, 0), "totp")).toEqual({ ok: false, reason: "invalid" });
  });

  it("dopo cinque errori blocca anche il codice giusto per 15 minuti", async () => {
    const u = await activate();
    const bad = wrongCode(u.secret);
    for (let i = 0; i < 5; i++) {
      expect(await verifySecondFactor(u.id, bad, "totp")).toEqual({ ok: false, reason: "invalid" });
    }
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: false, reason: "rate_limited" });
    expect(await verifySecondFactor(u.id, u.recoveryCodes[0]!, "recovery")).toEqual({
      ok: false,
      reason: "rate_limited",
    });

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10 * 60 * 1000 });
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: false, reason: "rate_limited" });

    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: true });
  });

  it("un successo azzera il contatore degli errori", async () => {
    const u = await activate();
    const bad = wrongCode(u.secret);
    for (let i = 0; i < 4; i++) await verifySecondFactor(u.id, bad, "totp");
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: true });
    for (let i = 0; i < 4; i++) {
      expect(await verifySecondFactor(u.id, bad, "totp")).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("il limite per IP vale per tutti gli utenti", async () => {
    const ip = `zinteg-${tag}-ip`;
    const u = await activate();
    for (let i = 0; i < 30; i++) await verifySecondFactor(u.id, "000000", "totp", { ip });
    const other = await activate();
    expect(await verifySecondFactor(other.id, codeFor(other.secret, 0), "totp", { ip })).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });
});

describe("rigenerazione dei codici di recupero", () => {
  it("senza un codice valido non cambia nulla; con il codice invalida i vecchi", async () => {
    const u = await activate();
    await expect(regenerateRecoveryCodes(u.id, { code: wrongCode(u.secret) })).rejects.toBeInstanceOf(ValidationError);
    expect(await verifySecondFactor(u.id, u.recoveryCodes[0]!, "recovery")).toEqual({ ok: true });

    const fresh = await regenerateRecoveryCodes(u.id, { code: codeFor(u.secret, 0) });
    expect(fresh).toHaveLength(10);
    expect(await verifySecondFactor(u.id, u.recoveryCodes[1]!, "recovery")).toEqual({ ok: false, reason: "invalid" });
    expect(await verifySecondFactor(u.id, fresh[0]!, "recovery")).toEqual({ ok: true });

    // Le sessioni restano: la pagina da cui si rigenera deve poter mostrare i codici nuovi.
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "totp.recovery_regenerated" } })).toBe(1);
    expect(mails().some((m) => m.includes(u.email) && /rigenerati/i.test(m))).toBe(true);
  });
});

describe("segreti nei posti che restano", () => {
  it("il segreto e i codici non compaiono in log, audit ed email", async () => {
    logged.length = 0;
    const u = await seedUser();
    const begin = await beginEnrollment(u.id, u.email);
    const { recoveryCodes } = await confirmEnrollment(u.id, codeFor(begin.secret, -1));
    await verifySecondFactor(u.id, "000000", "totp");
    await verifySecondFactor(u.id, recoveryCodes[0]!, "recovery");
    const fresh = await regenerateRecoveryCodes(u.id, { code: codeFor(begin.secret, 0) });

    const secrets = [begin.secret, ...recoveryCodes, ...fresh, begin.uri];
    const everything = [
      ...logged,
      ...mails(),
      JSON.stringify(await platformDb.auditLog.findMany({ where: { userId: u.id } })),
    ].join("\n");
    for (const s of secrets) expect(everything).not.toContain(s);
    expect(mails().length).toBeGreaterThanOrEqual(2);
  });
});

describe("disattivazione", () => {
  it("con un codice dell'app: righe e codici cancellati, sessioni chiuse, registro e email", async () => {
    const u = await activate();
    const before = Date.now() - 60_000; // una sessione nata prima della disattivazione
    await disableTotp(u.id, "totp", codeFor(u.secret, 0), "198.51.100.7");

    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(await platformDb.userTotp.count({ where: { userId: u.id } })).toBe(0);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(0);
    const row = await platformDb.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.passwordChangedAt).not.toBeNull();
    expect(isStaleAfterPasswordChange(row.passwordChangedAt, before)).toBe(true);

    const audit = await platformDb.auditLog.findMany({ where: { userId: u.id, action: "totp.disabled" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.organizationId).toBe(orgId);
    expect(audit[0]!.entityType).toBe("User");
    expect(audit[0]!.entityId).toBe(u.id);
    expect(audit[0]!.before).toBeNull();
    expect(audit[0]!.after).toBeNull();
    expect(mails().filter((m) => m.includes(u.email) && /disattivato/i.test(m))).toHaveLength(1);
  });

  it("con un codice di recupero: stesso esito", async () => {
    const u = await activate();
    await disableTotp(u.id, "recovery", u.recoveryCodes[3]!);
    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(0);
  });

  it("codice sbagliato: non cambia niente e non parte nessuna email", async () => {
    const u = await activate();
    await expect(disableTotp(u.id, "totp", wrongCode(u.secret))).rejects.toBeInstanceOf(ValidationError);
    await expect(disableTotp(u.id, "recovery", "ZZZZZ-ZZZZZ")).rejects.toBeInstanceOf(ValidationError);
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "totp.disabled" } })).toBe(0);
    expect(mails().some((m) => m.includes(u.email) && /disattivato/i.test(m))).toBe(false);
  });

  it("un amministratore della piattaforma non puo': errore applicativo, TOTP intatto, nessun tentativo consumato", async () => {
    const u = await activate();
    await platformDb.platformAdmin.create({ data: { userId: u.id, grantedBy: "test" } });
    await expect(disableTotp(u.id, "totp", codeFor(u.secret, 0))).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(disableTotp(u.id, "recovery", u.recoveryCodes[0]!)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    // Il codice giusto non e' stato speso dal tentativo rifiutato.
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: true });
    expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "totp.disabled" } })).toBe(0);
  });

  it("il rate limit e' quello del login: cinque errori alla disattivazione bloccano anche il login e la disattivazione col codice giusto", async () => {
    const u = await activate();
    const bad = wrongCode(u.secret);
    for (let i = 0; i < 5; i++) {
      await expect(disableTotp(u.id, "totp", bad)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 0), "totp")).toEqual({ ok: false, reason: "rate_limited" });
    await expect(disableTotp(u.id, "totp", codeFor(u.secret, 0))).rejects.toBeInstanceOf(RateLimitedError);
    expect(await hasConfirmedTotp(u.id)).toBe(true);
  });

  it("senza TOTP attivo: errore, niente scritto", async () => {
    const u = await seedUser();
    await expect(disableTotp(u.id, "totp", "123456")).rejects.toBeInstanceOf(ValidationError);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
  });

  it("il segreto e i codici non compaiono in log, audit ed email", async () => {
    logged.length = 0;
    const u = await activate();
    await disableTotp(u.id, "recovery", u.recoveryCodes[0]!);
    const everything = [...logged, ...mails(), JSON.stringify(await platformDb.auditLog.findMany({ where: { userId: u.id } }))].join("\n");
    for (const s of [u.secret, ...u.recoveryCodes]) expect(everything).not.toContain(s);
  });
});

describe("stato per il Profilo", () => {
  it("spento, acceso con i codici non usati, e obbligatorio per un amministratore", async () => {
    const u = await seedUser();
    expect(await getTotpStatus(u.id)).toEqual({ enabled: false, since: null, unusedRecoveryCodes: 0, mandatory: false });
    await beginEnrollment(u.id, u.email); // riga non confermata: ancora spento
    expect((await getTotpStatus(u.id)).enabled).toBe(false);

    const a = await activate();
    await verifySecondFactor(a.id, a.recoveryCodes[0]!, "recovery");
    const on = await getTotpStatus(a.id);
    expect(on.enabled).toBe(true);
    expect(on.since).toBeInstanceOf(Date);
    expect(on.unusedRecoveryCodes).toBe(9);
    expect(on.mandatory).toBe(false);

    await platformDb.platformAdmin.create({ data: { userId: a.id, grantedBy: "test" } });
    expect((await getTotpStatus(a.id)).mandatory).toBe(true);
  });
});
