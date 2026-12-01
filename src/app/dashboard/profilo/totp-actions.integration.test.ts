import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { rateLimitReset } from "@/lib/rate-limit";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { codeFor, startMailbox, wrongCode, type Mailbox } from "@/tests/integration/totp";

const h = vi.hoisted(() => ({ actor: null as null | { id: string; email: string; via: string; isServiceAccount: boolean }, signedOut: 0 }));
vi.mock("@/auth", () => ({ signOut: async () => void (h.signedOut += 1) }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => h.actor }));
vi.mock("@/lib/auth/authorize", () => ({ clientIpFromHeaders: async () => "203.0.113.9" }));

import { beginEnrollment, confirmEnrollment, hasConfirmedTotp } from "@/modules/totp/totp.service";
import { disableTotpAction } from "./totp-actions";

/**
 * Le azioni del Profilo con il servizio vero. Cuore: chi agisce e' l'utente della sessione, qualunque
 * campo porti il modulo; un amministratore della piattaforma e la sessione di supporto non disattivano niente.
 */

const tag = randomUUID().slice(0, 8);
let orgId = "";
let mailbox: Mailbox;
const userIds: string[] = [];

async function activeUser(opts: { admin?: boolean } = {}) {
  const id = `u-zinteg-profile-${randomUUID()}`;
  const email = `${id}@test.local`;
  await platformDb.user.create({
    data: { id, name: "Anna Verdi", email, passwordHash: "x", memberships: { create: { organizationId: orgId, role: Role.member } } },
  });
  userIds.push(id);
  const begin = await beginEnrollment(id, email);
  const { recoveryCodes } = await confirmEnrollment(id, codeFor(begin.secret, -1));
  if (opts.admin) await platformDb.platformAdmin.create({ data: { userId: id, grantedBy: "test" } });
  return { id, email, secret: begin.secret, recoveryCodes };
}
const as = (u: { id: string; email: string }, via = "ui") => (h.actor = { id: u.id, email: u.email, via, isServiceAccount: false });
function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeAll(async () => {
  vi.stubEnv("EMAIL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  mailbox = await startMailbox();
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Profilo ${tag}` } })).id;
}, 60_000);
// L'IP fisso e' condiviso con altre suite e il contatore sta in Postgres: parte da zero a ogni prova.
beforeEach(async () => {
  await rateLimitReset("totp:ip:203.0.113.9");
  h.signedOut = 0;
});
afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await mailbox.close();
  vi.unstubAllEnvs();
});

describe("disattivazione dal Profilo", () => {
  it("un userId forgiato non sposta l'azione: A resta A, B non si tocca", async () => {
    const a = await activeUser();
    const b = await activeUser();
    as(a);
    // Il codice e' quello di A: con userId di B nel modulo disattiva A, mai B.
    const out = await disableTotpAction({}, form({ code: codeFor(a.secret, 0), userId: b.id }));
    expect(out.error).toBeUndefined();
    expect(await hasConfirmedTotp(a.id)).toBe(false);
    expect(await hasConfirmedTotp(b.id)).toBe(true);
    expect(h.signedOut).toBe(1);
  });

  it("il codice valido di B inviato da A non disattiva nessuno dei due", async () => {
    const a = await activeUser();
    const b = await activeUser();
    as(a);
    const out = await disableTotpAction({}, form({ code: codeFor(b.secret, 0), userId: b.id }));
    expect(out.error).toBe("Codice non valido o troppi tentativi");
    expect(await hasConfirmedTotp(a.id)).toBe(true);
    expect(await hasConfirmedTotp(b.id)).toBe(true);
    expect(h.signedOut).toBe(0);
  });

  it("con un codice di recupero", async () => {
    const a = await activeUser();
    as(a);
    expect((await disableTotpAction({}, form({ code: a.recoveryCodes[0]! }))).error).toBeUndefined();
    expect(await hasConfirmedTotp(a.id)).toBe(false);
  });

  it("un amministratore della piattaforma, anche col codice giusto, non disattiva il proprio", async () => {
    const admin = await activeUser({ admin: true });
    as(admin);
    const out = await disableTotpAction({}, form({ code: codeFor(admin.secret, 0) }));
    expect(out.error).toContain("obbligatorio");
    expect(await hasConfirmedTotp(admin.id)).toBe(true);
    expect(h.signedOut).toBe(0);
  });

  it("la sessione di supporto (id dell'amministratore, via support) non disattiva il TOTP dell'amministratore", async () => {
    const admin = await activeUser({ admin: true });
    const plain = await activeUser();
    as(admin, "support");
    const out = await disableTotpAction({}, form({ code: codeFor(admin.secret, 0), userId: plain.id }));
    expect(out.error).toBe("Operazione non consentita da questa sessione");
    expect(await hasConfirmedTotp(admin.id)).toBe(true);
    expect(await hasConfirmedTotp(plain.id)).toBe(true);
  });

  it("un codice sbagliato non cambia niente", async () => {
    const a = await activeUser();
    as(a);
    expect((await disableTotpAction({}, form({ code: wrongCode(a.secret) }))).error).toBe("Codice non valido o troppi tentativi");
    expect(await hasConfirmedTotp(a.id)).toBe(true);
  });
});
