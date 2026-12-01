import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { rateLimitReset } from "@/lib/rate-limit";
import { hashPassword } from "@/lib/auth/password";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Login in due passi sul database vero. Le tre porte della sola password (modulo, POST a
 * /api/v1/auth/login, authorize() del provider `credentials` che NextAuth espone su
 * /api/auth/callback/credentials) non aprono nessuna sessione a chi ha il TOTP o e' amministratore;
 * la sessione nasce solo dal provider `totp`. `signIn` e' sostituito da una funzione che chiama gli
 * stessi `authorize` di src/auth.ts e registra le sessioni che nascerebbero.
 */

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  sessions: [] as { provider: string; userId: string }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { value: h.jar.get(name) } : undefined),
    set: (name: string, value: string) => void h.jar.set(name, value),
    delete: (name: string) => void h.jar.delete(name),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  },
}));
// next-auth non si importa fuori da Next (cerca `next/server` senza estensione): basta la sua classe di errore.
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("@/auth", async () => {
  const { AuthError } = await import("next-auth");
  const { authorizeCredentials, authorizeTotp } = await import("@/lib/auth/authorize");
  return {
    signIn: async (provider: string, creds: Record<string, unknown>) => {
      const user = provider === "totp" ? await authorizeTotp(creds) : await authorizeCredentials(creds);
      if (!user) throw new AuthError("CredentialsSignin");
      h.sessions.push({ provider, userId: user.id });
    },
  };
});

import { authorizeCredentials, authorizeTotp } from "@/lib/auth/authorize";
import { MFA_TICKET_COOKIE, signTicket, setTicketCookie } from "@/lib/auth/mfa-ticket";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { jwtCallback } from "@/lib/auth/jwt-callbacks";
import { resolveApiUser, generateApiToken } from "@/lib/auth/api-token";
import { loginAction } from "@/app/login/actions";
import { POST as apiLogin } from "@/app/api/v1/auth/login/route";
import { beginEnrollment, confirmEnrollment, disableTotp } from "@/modules/totp/totp.service";
import { confirmEnrollmentAction, finishEnrollmentAction } from "@/app/login/configura-totp/actions";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "Password-di-prova-1";
let orgId = "";
const userIds: string[] = [];
const tokenHashes: string[] = [];

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function codeFor(secret: string, offset = 0): string {
  const counter = Math.floor(Date.now() / 1000 / 30) + offset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const d = createHmac("sha1", b32decode(secret)).update(msg).digest();
  const off = d[d.length - 1]! & 0x0f;
  const bin = ((d[off]! & 0x7f) << 24) | (d[off + 1]! << 16) | (d[off + 2]! << 8) | d[off + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

async function seedUser(kind: "plain" | "totp" | "admin" | "pending") {
  const id = `u-zinteg-mfa-${randomUUID()}`;
  const email = `${id}@test.local`;
  await platformDb.user.create({
    data: {
      id,
      name: "Anna Verdi",
      email,
      passwordHash: await hashPassword(PASSWORD),
      memberships: { create: { organizationId: orgId, role: Role.member } },
    },
  });
  userIds.push(id);
  if (kind === "admin") await platformDb.platformAdmin.create({ data: { userId: id, grantedBy: "test" } });
  let secret = "";
  let recoveryCodes: string[] = [];
  if (kind === "totp") {
    const begin = await beginEnrollment(id, email);
    secret = begin.secret;
    recoveryCodes = (await confirmEnrollment(id, codeFor(secret, -1))).recoveryCodes;
  }
  // Attivazione abbandonata a meta': la riga esiste ma non e' confermata, non protegge niente.
  if (kind === "pending") secret = (await beginEnrollment(id, email)).secret;
  return { id, email, secret, recoveryCodes };
}

/** Un codice valido e diverso da quello gia' consumato all'attivazione (passo -1): il passo +1. */
const freshCode = (secret: string) => codeFor(secret, 1);

function formWith(email: string, password: string) {
  const f = new FormData();
  f.set("email", email);
  f.set("password", password);
  return f;
}
async function submit(email: string, password: string) {
  try {
    return { result: await loginAction({}, formWith(email, password)), redirectTo: null as string | null };
  } catch (e) {
    return { result: null, redirectTo: (e as { url?: string }).url ?? "ERRORE" };
  }
}
function apiReq(body: Record<string, unknown>) {
  return new NextRequest("http://localhost:3000/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify(body),
  });
}
async function apiCall(body: Record<string, unknown>) {
  const res = await apiLogin(apiReq(body));
  return { status: res.status, body: (await res.json()) as { error?: { code: string } } };
}

function sessionOf(userId: string) {
  return h.sessions.filter((s) => s.userId === userId);
}

beforeAll(async () => {
  vi.stubEnv("EMAIL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("AUTH_SECRET", randomBytes(16).toString("hex"));
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Mfa ${tag}` } })).id;
}, 60_000);

// L'IP fisso e' condiviso con altre suite e il contatore sta in Postgres: parte da zero a ogni prova.
beforeEach(async () => {
  await rateLimitReset("totp:ip:203.0.113.9");
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'login:%'`;
  h.jar.clear();
  h.sessions.length = 0;
});

afterAll(async () => {
  await platformDb.apiToken.deleteMany({ where: { tokenHash: { in: tokenHashes } } });
  await platformDb.platformAdmin.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  vi.unstubAllEnvs();
}, 60_000);

describe("porta 1: il modulo di accesso", () => {
  it("con il TOTP: la sola password manda a /login/codice, con un biglietto, e nessuna sessione", async () => {
    const u = await seedUser("totp");
    const out = await submit(u.email, PASSWORD);
    expect(out.redirectTo).toBe("/login/codice");
    expect(h.sessions).toEqual([]);
    expect(h.jar.has(MFA_TICKET_COOKIE)).toBe(true);
  });

  it("amministratore senza TOTP: /login/configura-totp", async () => {
    const u = await seedUser("admin");
    expect((await submit(u.email, PASSWORD)).redirectTo).toBe("/login/configura-totp");
    expect(h.sessions).toEqual([]);
  });

  it("password sbagliata di chi ha il TOTP: il messaggio di sempre, nessun biglietto", async () => {
    const u = await seedUser("totp");
    const out = await submit(u.email, "sbagliata-1234");
    expect(out.result).toEqual({ error: "Email o password non validi." });
    expect(h.jar.size).toBe(0);
  });

  it("chi non ha il TOTP e non e' amministratore: il codice di oggi, signIn con le credenziali", async () => {
    const u = await seedUser("plain");
    const out = await submit(u.email, PASSWORD);
    expect(out.redirectTo).toBeNull();
    expect(sessionOf(u.id)).toEqual([{ provider: "credentials", userId: u.id }]);
    expect(h.jar.size).toBe(0);
  });
});

describe("porta 2: POST /api/v1/auth/login", () => {
  it("con il TOTP e senza codice: 401 TOTP_REQUIRED, nessuna sessione", async () => {
    const u = await seedUser("totp");
    const r = await apiCall({ email: u.email, password: PASSWORD });
    expect(r.status).toBe(401);
    expect(r.body.error?.code).toBe("TOTP_REQUIRED");
    expect(h.sessions).toEqual([]);
  });

  it("password sbagliata: UNAUTHORIZED, non rivela che c'e' il TOTP", async () => {
    const u = await seedUser("totp");
    const r = await apiCall({ email: u.email, password: "sbagliata-1234" });
    expect(r.body.error?.code).toBe("UNAUTHORIZED");
  });

  it("codice sbagliato: 401 UNAUTHORIZED, nessuna sessione", async () => {
    const u = await seedUser("totp");
    const r = await apiCall({ email: u.email, password: PASSWORD, code: "000000" });
    expect(r.status).toBe(401);
    expect(h.sessions).toEqual([]);
  });

  it("codice giusto: 200 e sessione dal provider totp; il JWT ha mfa", async () => {
    const u = await seedUser("totp");
    const r = await apiCall({ email: u.email, password: PASSWORD, code: freshCode(u.secret) });
    expect(r.status).toBe(200);
    expect(h.sessions).toEqual([{ provider: "totp", userId: u.id }]);
    const token = await jwtCallback({
      token: {},
      user: { id: u.id, role: Role.member, organizationId: orgId } as never,
      account: { provider: "totp" },
    });
    expect(token["mfa"]).toBe(true);
  });

  it("un codice di recupero vale una volta sola", async () => {
    const u = await seedUser("totp");
    const code = u.recoveryCodes[0]!;
    expect((await apiCall({ email: u.email, password: PASSWORD, code })).status).toBe(200);
    expect((await apiCall({ email: u.email, password: PASSWORD, code })).status).toBe(401);
  });

  it("amministratore senza TOTP: 401 TOTP_ENROLLMENT_REQUIRED", async () => {
    const u = await seedUser("admin");
    const r = await apiCall({ email: u.email, password: PASSWORD });
    expect(r.status).toBe(401);
    expect(r.body.error?.code).toBe("TOTP_ENROLLMENT_REQUIRED");
    expect(h.sessions).toEqual([]);
  });

  it("chi non ha il TOTP: 200 come oggi, provider credentials", async () => {
    const u = await seedUser("plain");
    expect((await apiCall({ email: u.email, password: PASSWORD })).status).toBe(200);
    expect(h.sessions).toEqual([{ provider: "credentials", userId: u.id }]);
  });
});

describe("porta 3: authorize() del provider credentials (POST diretta a /api/auth/callback/credentials)", () => {
  it("con il TOTP: null anche con la password giusta", async () => {
    const u = await seedUser("totp");
    expect(await authorizeCredentials({ email: u.email, password: PASSWORD })).toBeNull();
  });

  it("amministratore: null anche senza TOTP", async () => {
    const u = await seedUser("admin");
    expect(await authorizeCredentials({ email: u.email, password: PASSWORD })).toBeNull();
  });

  it("chi non ha il TOTP: l'utente di sempre", async () => {
    const u = await seedUser("plain");
    expect(await authorizeCredentials({ email: u.email, password: PASSWORD })).toMatchObject({
      id: u.id,
      email: u.email,
      role: Role.member,
      organizationId: orgId,
    });
  });

  it("il provider totp non apre a chi non ha il TOTP, con la sola password o con un codice qualunque", async () => {
    const u = await seedUser("plain");
    expect(await authorizeTotp({ email: u.email, password: PASSWORD, code: "123456" })).toBeNull();
    expect(await authorizeTotp({ email: u.email, password: PASSWORD })).toBeNull();
  });
});

describe("biglietto del secondo passo", () => {
  async function ticketFor(userId: string, mode: "verify" | "enroll" | "enrolled" = "verify") {
    await setTicketCookie({ userId, method: "password", mode });
    return h.jar.get(MFA_TICKET_COOKIE)!;
  }

  it("con il codice giusto nasce la sessione, ricostruita dal database, e il cookie sparisce", async () => {
    const u = await seedUser("totp");
    const ticket = await ticketFor(u.id);
    const user = await authorizeTotp({ ticket, code: freshCode(u.secret) });
    expect(user).toMatchObject({ id: u.id, role: Role.member, organizationId: orgId });
    expect(h.jar.has(MFA_TICKET_COOKIE)).toBe(false);
    const token = await jwtCallback({ token: {}, user: user as never, account: { provider: "totp" } });
    expect(token).toMatchObject({ id: u.id, mfa: true });
  });

  it("il biglietto non si riusa: ne' dal cookie, ne' rimettendo lo stesso valore firmato", async () => {
    const u = await seedUser("totp");
    const ticket = await ticketFor(u.id);
    expect(await authorizeTotp({ ticket, code: "000000" })).toBeNull(); // errore: consumato lo stesso
    expect(await authorizeTotp({ ticket, code: freshCode(u.secret) })).toBeNull(); // cookie assente
    h.jar.set(MFA_TICKET_COOKIE, ticket); // lo stesso valore copiato altrove
    expect(await authorizeTotp({ ticket, code: freshCode(u.secret) })).toBeNull(); // jti gia' usato
  });

  it("scaduto: nessuna sessione", async () => {
    const u = await seedUser("totp");
    const expired = signTicket(
      { userId: u.id, method: "password", mode: "verify", exp: Date.now() - 1000, jti: randomUUID() },
      process.env["AUTH_SECRET"]!,
    );
    h.jar.set(MFA_TICKET_COOKIE, expired);
    expect(await authorizeTotp({ ticket: expired, code: freshCode(u.secret) })).toBeNull();
  });

  it("firma cambiata: nessuna sessione", async () => {
    const u = await seedUser("totp");
    const forged = signTicket(
      { userId: u.id, method: "password", mode: "verify", exp: Date.now() + 60_000, jti: randomUUID() },
      "un-altro-segreto",
    );
    h.jar.set(MFA_TICKET_COOKIE, forged);
    expect(await authorizeTotp({ ticket: forged, code: freshCode(u.secret) })).toBeNull();
  });

  it("biglietto di un altro utente: il codice dell'altro non apre", async () => {
    const a = await seedUser("totp");
    const b = await seedUser("totp");
    const ticketOfB = await ticketFor(b.id);
    expect(await authorizeTotp({ ticket: ticketOfB, code: freshCode(a.secret) })).toBeNull();
  });

  it("il campo del modulo deve essere lo stesso valore del cookie", async () => {
    const u = await seedUser("totp");
    const inCookie = await ticketFor(u.id);
    const other = await ticketFor(u.id);
    h.jar.set(MFA_TICKET_COOKIE, inCookie);
    expect(await authorizeTotp({ ticket: other, code: freshCode(u.secret) })).toBeNull();
  });

  it("enroll non apre mai una sessione, nemmeno a TOTP confermato; enrolled si, ma solo a TOTP confermato", async () => {
    const u = await seedUser("admin");
    expect(await authorizeTotp({ ticket: await ticketFor(u.id, "enroll"), code: "" })).toBeNull();
    // enrolled senza attivazione confermata: null
    expect(await authorizeTotp({ ticket: await ticketFor(u.id, "enrolled"), code: "" })).toBeNull();
    const begin = await beginEnrollment(u.id, u.email);
    await confirmEnrollment(u.id, codeFor(begin.secret, -1));
    expect(await authorizeTotp({ ticket: await ticketFor(u.id, "enroll"), code: "" })).toBeNull();
    expect(await authorizeTotp({ ticket: await ticketFor(u.id, "enrolled"), code: "" })).toMatchObject({ id: u.id });
  });

  it("la corsa: il biglietto enroll dell'attaccante non apre dopo la conferma del vero amministratore", async () => {
    const u = await seedUser("admin");
    const attacker = await ticketFor(u.id, "enroll");
    const real = await ticketFor(u.id, "enroll");
    h.jar.set(MFA_TICKET_COOKIE, real);
    const begin = await beginEnrollment(u.id, u.email);
    const form = new FormData();
    form.set("code", codeFor(begin.secret, -1));
    const confirmed = await confirmEnrollmentAction({}, form);
    expect(confirmed.recoveryCodes).toHaveLength(10);

    // L'attaccante rimette il proprio biglietto: ne' dall'azione, ne' dalla POST diretta al provider.
    h.jar.set(MFA_TICKET_COOKIE, attacker);
    expect((await finishEnrollmentAction()).error).toBeTruthy();
    h.jar.set(MFA_TICKET_COOKIE, attacker);
    expect(await authorizeTotp({ ticket: attacker, code: "" })).toBeNull();
    expect(h.sessions).toEqual([]);
  });

  it("flusso legittimo: conferma, biglietto enrolled, sessione", async () => {
    const u = await seedUser("admin");
    h.jar.set(MFA_TICKET_COOKIE, await ticketFor(u.id, "enroll"));
    const begin = await beginEnrollment(u.id, u.email);
    const form = new FormData();
    form.set("code", codeFor(begin.secret, -1));
    expect((await confirmEnrollmentAction({}, form)).error).toBeUndefined();
    const [data] = h.jar.get(MFA_TICKET_COOKIE)!.split(".");
    expect(JSON.parse(Buffer.from(data!, "base64url").toString())).toMatchObject({ userId: u.id, mode: "enrolled" });
    await finishEnrollmentAction();
    expect(h.sessions).toEqual([{ provider: "totp", userId: u.id }]);
    const token = await jwtCallback({ token: {}, user: { id: u.id } as never, account: { provider: "totp" } });
    expect(token).toMatchObject({ id: u.id, mfa: true });
  });
});

describe("token API", () => {
  it("un Bearer di un utente con il TOTP vale come prima, senza secondo fattore", async () => {
    const u = await seedUser("totp");
    const { token, tokenHash } = generateApiToken("api");
    tokenHashes.push(tokenHash);
    await platformDb.apiToken.create({
      data: { organizationId: orgId, userId: u.id, name: "zinteg", tokenHash, kind: "api" },
    });
    expect(await resolveApiUser(`Bearer ${token}`)).toMatchObject({ id: u.id });
  });
});

describe("utente normale con l'attivazione abbandonata", () => {
  it("la riga non confermata e' ignorata su tutte le porte: entra come prima", async () => {
    const u = await seedUser("pending");
    // porta 1: il modulo
    const out = await submit(u.email, PASSWORD);
    expect(out.redirectTo).toBeNull();
    expect(sessionOf(u.id)).toEqual([{ provider: "credentials", userId: u.id }]);
    expect(h.jar.has(MFA_TICKET_COOKIE)).toBe(false);
    // porta 2: l'API
    expect((await apiCall({ email: u.email, password: PASSWORD })).status).toBe(200);
    // porta 3: authorize() del provider credentials
    expect(await authorizeCredentials({ email: u.email, password: PASSWORD })).toMatchObject({ id: u.id });
    expect(h.jar.has(MFA_TICKET_COOKIE)).toBe(false);
  });

  it("il provider totp non apre con una riga non confermata, nemmeno con un codice giusto", async () => {
    const u = await seedUser("pending");
    const row = await platformDb.userTotp.findUniqueOrThrow({ where: { userId: u.id } });
    expect(row.confirmedAt).toBeNull();
    expect(await authorizeTotp({ email: u.email, password: PASSWORD, code: codeFor(u.secret, 0) })).toBeNull();
  });
});

describe("dopo la disattivazione dal Profilo", () => {
  it("rientra con la sola password su tutte le porte, e le sessioni nate prima non valgono piu'", async () => {
    const u = await seedUser("totp");
    const loginAt = Date.now() - 60_000;
    await disableTotp(u.id, "totp", codeFor(u.secret, 1));

    expect((await submit(u.email, PASSWORD)).redirectTo).toBeNull();
    expect(sessionOf(u.id)).toEqual([{ provider: "credentials", userId: u.id }]);
    expect((await apiCall({ email: u.email, password: PASSWORD })).status).toBe(200);
    expect(await authorizeCredentials({ email: u.email, password: PASSWORD })).toMatchObject({ id: u.id });

    const row = await platformDb.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(isStaleAfterPasswordChange(row.passwordChangedAt, loginAt)).toBe(true);
    // Una sessione nata dopo la disattivazione vale.
    expect(isStaleAfterPasswordChange(row.passwordChangedAt, Date.now() + 1000)).toBe(false);
  });

  it("con un codice di recupero: vecchi codici e vecchio segreto non aprono piu'", async () => {
    const u = await seedUser("totp");
    await disableTotp(u.id, "recovery", u.recoveryCodes[0]!);
    expect(await authorizeTotp({ email: u.email, password: PASSWORD, code: u.recoveryCodes[1]! })).toBeNull();
    expect(await authorizeTotp({ email: u.email, password: PASSWORD, code: codeFor(u.secret, 1) })).toBeNull();
  });

  it("un token API resta valido (non dipende dal secondo fattore ne' da passwordChangedAt)", async () => {
    const u = await seedUser("totp");
    const { token, tokenHash } = generateApiToken("api");
    tokenHashes.push(tokenHash);
    await platformDb.apiToken.create({ data: { organizationId: orgId, userId: u.id, name: "zinteg", tokenHash, kind: "api" } });
    await disableTotp(u.id, "totp", codeFor(u.secret, 1));
    expect(await platformDb.userTotp.findUnique({ where: { userId: u.id } })).toBeNull();
    expect(await resolveApiUser(`Bearer ${token}`)).toMatchObject({ id: u.id });
  });
});
