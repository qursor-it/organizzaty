import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { codeFor, startMailbox, type Mailbox } from "@/tests/integration/totp";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

// Per provare l'atomicita': la riga di PlatformAuditLog e' l'ultimo passo della transazione.
vi.mock("@/modules/platform/platform-audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/platform/platform-audit")>();
  return { ...actual, recordPlatformAudit: vi.fn(actual.recordPlatformAudit) };
});

import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import { beginEnrollment, confirmEnrollment, hasConfirmedTotp, verifySecondFactor } from "@/modules/totp/totp.service";
import { listTotpMembers, resetUserTotp } from "./platform.service";

const tag = randomUUID().slice(0, 8);
const REASON = "Ha perso telefono e codici di recupero";
let orgA = "";
let orgB = "";
let mailbox: Mailbox;
const userIds: string[] = [];
const admin = { id: `u-zinteg-reset-op-${tag}`, email: `op-${tag}@test.local`, name: "Operatore Prova" } as PlatformAdminActor;
const logged: string[] = [];

async function member(orgId: string, opts: { totp?: boolean; admin?: boolean; inactive?: boolean; deleted?: boolean; service?: boolean } = {}) {
  const id = `u-zinteg-reset-${randomUUID()}`;
  const email = `${id}@test.local`;
  await platformDb.user.create({
    data: {
      id,
      name: "Anna Verdi",
      email,
      passwordHash: "x",
      isActive: !opts.inactive,
      deletedAt: opts.deleted ? new Date() : null,
      isServiceAccount: opts.service === true,
      memberships: { create: { organizationId: orgId, role: Role.member } },
    },
  });
  userIds.push(id);
  let secret = "";
  let recoveryCodes: string[] = [];
  if (opts.totp !== false) {
    const begin = await beginEnrollment(id, email);
    secret = begin.secret;
    recoveryCodes = (await confirmEnrollment(id, codeFor(secret, -1))).recoveryCodes;
  }
  if (opts.admin) await platformDb.platformAdmin.create({ data: { userId: id, grantedBy: "test" } });
  return { id, email, secret, recoveryCodes };
}

const resetMails = (email: string) => mailbox.mailsTo(email).filter((m) => /azzerato dal supporto/i.test(m));
const platformRows = (entityId: string) => platformDb.platformAuditLog.findMany({ where: { entityId, action: "totp.reset" } });
const orgRows = (entityId: string) => platformDb.auditLog.findMany({ where: { entityId, action: "totp.reset" } });

beforeAll(async () => {
  vi.stubEnv("EMAIL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  mailbox = await startMailbox();
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")));
  }
  orgA = (await createTestOrganization({ data: { name: `ZIntegTest ResetA ${tag}` } })).id;
  orgB = (await createTestOrganization({ data: { name: `ZIntegTest ResetB ${tag}` } })).id;
}, 60_000);

afterAll(async () => {
  // PlatformAuditLog e' append-only anche per hub_platform: le sue righe restano (senza chiavi esterne),
  // ogni test usa utenti con id nuovi. Si tolgono il contatore del rate limit e il resto.
  // Anche le chiavi degli utenti che agiscono come operatore (il caso `self`).
  const buckets = [admin.id, ...userIds].map((id) => `platform:action:${id}`);
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ANY(${buckets})`;
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: [orgA, orgB] } } });
  await mailbox.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("elenco dei membri con il TOTP", () => {
  it("solo membri attivi di quell'azienda con il TOTP confermato, con l'indicazione dell'amministratore", async () => {
    const ok = await member(orgA);
    const adminMember = await member(orgA, { admin: true });
    const senza = await member(orgA, { totp: false });
    const inattivo = await member(orgA, { inactive: true });
    const altra = await member(orgB);
    const rows = await listTotpMembers(admin, orgA);
    const ids = rows.map((r) => r.userId);
    expect(ids).toEqual(expect.arrayContaining([ok.id, adminMember.id]));
    expect(ids).not.toContain(senza.id);
    expect(ids).not.toContain(inattivo.id);
    expect(ids).not.toContain(altra.id);
    expect(rows.find((r) => r.userId === adminMember.id)!.isPlatformAdmin).toBe(true);
    expect(rows.find((r) => r.userId === ok.id)).toMatchObject({ email: ok.email, isPlatformAdmin: false });
    expect(rows.find((r) => r.userId === ok.id)!.since).toBeInstanceOf(Date);
  });
});

describe("azzeramento", () => {
  it("cancella il TOTP, chiude le sessioni, scrive i due registri e manda l'email", async () => {
    const u = await member(orgA);
    mailbox.clear();
    logged.length = 0;
    await resetUserTotp(admin, orgA, u.id, REASON);

    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(0);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).not.toBeNull();

    const platform = await platformRows(u.id);
    expect(platform).toHaveLength(1);
    expect(platform[0]).toMatchObject({ organizationId: orgA, actorUserId: admin.id, actorEmail: admin.email, entityType: "User", reason: REASON });

    const org = await orgRows(u.id);
    expect(org).toHaveLength(1);
    expect(org[0]).toMatchObject({ organizationId: orgA, userId: null, entityType: "User", channel: "support" });
    expect(org[0]!.after).toEqual({ operatorName: "Operatore Prova", reason: REASON });

    expect(resetMails(u.email)).toHaveLength(1);
    const everything = [...logged, ...mailbox.mails(), JSON.stringify(platform), JSON.stringify(org)].join("\n");
    for (const s of [u.secret, ...u.recoveryCodes]) expect(everything).not.toContain(s);
    // Il codice vecchio non vale piu'.
    expect(await verifySecondFactor(u.id, codeFor(u.secret, 1), "totp")).toEqual({ ok: false, reason: "invalid" });
  });

  it("un utente di un'altra azienda non si azzera dalla scheda sbagliata: niente scritto", async () => {
    const u = await member(orgB);
    mailbox.clear();
    await expect(resetUserTotp(admin, orgA, u.id, REASON)).rejects.toThrow("non è un membro attivo di questa azienda");
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    expect(await platformRows(u.id)).toHaveLength(0);
    expect(await orgRows(u.id)).toHaveLength(0);
    expect(resetMails(u.email)).toHaveLength(0);
  });

  it("un amministratore della piattaforma non si azzera da qui, nemmeno se e' l'operatore stesso", async () => {
    const target = await member(orgA, { admin: true });
    mailbox.clear();
    await expect(resetUserTotp(admin, orgA, target.id, REASON)).rejects.toThrow("usa lo script");
    // L'operatore che prova a azzerare il proprio TOTP: stessa strada, stesso rifiuto.
    const self = { id: target.id, email: target.email, name: "Se Stesso" } as PlatformAdminActor;
    await expect(resetUserTotp(self, orgA, target.id, REASON)).rejects.toThrow("usa lo script");
    expect(await hasConfirmedTotp(target.id)).toBe(true);
    expect(await platformRows(target.id)).toHaveLength(0);
    expect(await orgRows(target.id)).toHaveLength(0);
    expect(resetMails(target.email)).toHaveLength(0);
  });

  it("utente senza TOTP, disattivato o motivo corto: rifiutati, niente scritto", async () => {
    const senza = await member(orgA, { totp: false });
    const inattivo = await member(orgA, { inactive: true });
    const ok = await member(orgA);
    const cancellato = await member(orgA, { deleted: true });
    const macchina = await member(orgA, { service: true });
    mailbox.clear();
    await expect(resetUserTotp(admin, orgA, senza.id, REASON)).rejects.toThrow("non ha il codice a due passaggi attivo");
    await expect(resetUserTotp(admin, orgA, inattivo.id, REASON)).rejects.toThrow("non è un membro attivo");
    await expect(resetUserTotp(admin, orgA, cancellato.id, REASON)).rejects.toThrow("non è un membro attivo");
    await expect(resetUserTotp(admin, orgA, macchina.id, REASON)).rejects.toThrow("non è un membro attivo");
    await expect(resetUserTotp(admin, orgA, ok.id, "corto")).rejects.toThrow("almeno 10 caratteri");
    for (const u of [ok, inattivo, cancellato, macchina]) expect(await hasConfirmedTotp(u.id)).toBe(true);
    for (const u of [senza, inattivo, cancellato, macchina, ok]) {
      expect(await platformRows(u.id)).toHaveLength(0);
      expect(await orgRows(u.id)).toHaveLength(0);
      expect(resetMails(u.email)).toHaveLength(0);
    }
  });

  it("se la scrittura del registro di piattaforma fallisce, niente si salva e nessuna email parte", async () => {
    const u = await member(orgA);
    mailbox.clear();
    vi.mocked(recordPlatformAudit).mockRejectedValueOnce(new Error("registro rifiutato"));
    await expect(resetUserTotp(admin, orgA, u.id, REASON)).rejects.toThrow("registro rifiutato");
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(10);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    expect(await orgRows(u.id)).toHaveLength(0);
    expect(resetMails(u.email)).toHaveLength(0);
    // Riprovando riesce.
    await resetUserTotp(admin, orgA, u.id, REASON);
    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(resetMails(u.email)).toHaveLength(1);
  });
});
