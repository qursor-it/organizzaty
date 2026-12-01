import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { platformDb } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { hashToken } from "@/lib/auth/token-hash";
import { ConflictError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { rateLimitReset } from "@/lib/rate-limit";
import { Role } from "@/generated/prisma/client";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Enumerazione degli indirizzi su tutte le superfici (C1, task 12a), sul database vero e con lo stub SMTP.
 *
 * Per un indirizzo nuovo, uno con un account attivo, uno con un account disattivato e uno con un invito
 * pendente si confronta, superficie per superficie (richiesta di registrazione, rinvio del link, recupero
 * password, login): la forma della risposta, il lavoro fatto PRIMA della risposta (nessuna riga e nessuna
 * email: la struttura dei contatori dei limiti e' la stessa) e, solo dopo il lavoro rimandato, cio' che per
 * natura va a una persona sola (l'email all'indirizzo). I tempi sono un controllo di massima, non una prova.
 * Poi invito e creazione diretta oltre il tetto di cinque risposte chiare al giorno: stessa frase vaga per
 * account attivo e disattivato.
 *
 * Il tag casuale rende unici indirizzi e IP: i contatori sopravvivono tra le corse, quelli globali si azzerano.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ "x-forwarded-for": currentIp })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("@/auth", () => ({
  signOut: vi.fn(),
  // Come il provider credentials: usa il vero authorize, null = AuthError, altrimenti il redirect del successo.
  signIn: vi.fn(async (_provider: string, credentials: Record<string, unknown>) => {
    const { authorizeCredentials } = await import("@/lib/auth/authorize");
    if (!(await authorizeCredentials(credentials))) {
      const { AuthError } = await import("next-auth");
      throw new AuthError("CredentialsSignin");
    }
    throw new Error("NEXT_REDIRECT /dashboard");
  }),
}));

import { loginAction } from "@/app/login/actions";
import { createInvitation } from "@/modules/invitations/invitation.service";
import { requestPasswordReset } from "@/modules/password-reset/password-reset.service";
import { createUserWithPassword } from "@/modules/users/user.service";
import { requestRegistration, resendRegistration } from "./registration.service";

const tag = randomUUID().slice(0, 8);
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const PASSWORD = "Password-Giusta-123";
let currentIp = "";
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
let orgId = "";
let passwordHash = "";
let counter = 0;
let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
const originalEnv: Record<string, string | undefined> = {};
const userIds: string[] = [];
const orgIds: string[] = [];
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const settle = async () => {
  await Promise.all(jobs.splice(0).map((work) => work()));
};

const ipOf = () => `zinteg-enum-${tag}-ip${counter++}`;
const emailOf = (label = "x") => `zinteg-enum-${tag}-${label}${counter++}@test.local`;
const prefix = `zinteg-enum-${tag}`;

type Kind = "nuovo" | "attivo" | "disattivato" | "invito";
const KINDS: Kind[] = ["nuovo", "attivo", "disattivato", "invito"];

/** Un indirizzo per ciascuno dei quattro casi. Gli utenti hanno azienda e password, cosi' valgono anche per il login. */
async function addresses(): Promise<Record<Kind, string>> {
  const out = { nuovo: emailOf("nuovo"), attivo: emailOf("attivo"), disattivato: emailOf("off"), invito: emailOf("inv") };
  for (const [kind, isActive] of [["attivo", true], ["disattivato", false]] as const) {
    const user = await platformDb.user.create({
      data: {
        name: `Esistente ${kind}`,
        email: out[kind],
        passwordHash,
        isActive,
        memberships: { create: { organizationId: orgId, role: Role.member } },
      },
    });
    userIds.push(user.id);
  }
  await platformDb.invitation.create({
    data: {
      organizationId: orgId,
      name: "Invitato",
      invitedById: "nessuno",
      email: out.invito,
      tokenHash: hashToken(randomUUID()),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return out;
}

function mails(): string[] {
  return readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="));
}
const mailsTo = (email: string) => mails().filter((m) => new RegExp(`^To:.*${email}`, "mi").test(m));
const tokenIn = (eml: string) => /registrati\/conferma\/([\w-]{43})/.exec(eml)![1]!;
const pendingRows = (email: string) => platformDb.pendingRegistration.findMany({ where: { email } });

/** I contatori dei limiti oggi: chiave -> numero. */
async function buckets(like: string): Promise<Map<string, number>> {
  const rows = await platformDb.$queryRaw<{ key: string; count: number }[]>`SELECT "key", "count" FROM "RateLimitBucket" WHERE "key" LIKE ${like}`;
  return new Map(rows.map((r) => [r.key, Number(r.count)]));
}

/**
 * Quali contatori sono cresciuti e di quanto, con l'IP e l'indirizzo sostituiti da segnaposto: due richieste
 * "dello stesso tipo" lasciano lo stesso disegno, qualunque sia l'indirizzo.
 */
function shape(before: Map<string, number>, after: Map<string, number>, address: string, ip: string): string[] {
  const out: string[] = [];
  for (const [key, count] of after) {
    const delta = count - (before.get(key) ?? 0);
    if (delta !== 0) out.push(`${key.split(address).join("<email>").split(ip).join("<ip>")} +${delta}`);
  }
  return out.sort();
}

function mailOnly(text: string) {
  return { sola: text.includes("sola azienda"), invito: text.includes("invito in sospeso"), link: /registrati\/conferma/.test(text) };
}

beforeAll(async () => {
  originalRow = (await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } })) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "enum-"));
  stub = await startSmtpStub({ dir });
  vi.spyOn(console, "info").mockImplementation(() => {});
  passwordHash = await hashPassword(PASSWORD);
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest Enum ${tag}` } })).id;
  orgIds.push(orgId);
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
  await rateLimitReset("register:global:day");
  await rateLimitReset("register:global:noop");
});

afterEach(async () => {
  await settle();
  await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: prefix } } });
  await platformDb.passwordResetToken.deleteMany({ where: { user: { email: { startsWith: prefix } } } });
  await platformDb.invitation.deleteMany({ where: { email: { startsWith: prefix } } });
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
  await rateLimitReset("register:global:noop");
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`%${prefix}%`}`;
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  const extra = await platformDb.user.findMany({ where: { email: { startsWith: prefix } }, select: { id: true } });
  const ids = [...new Set([...userIds, ...extra.map((u) => u.id)])];
  await platformDb.userProfile.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.membership.deleteMany({ where: { OR: [{ userId: { in: ids } }, { organizationId: { in: orgIds } }] } });
  await platformDb.user.deleteMany({ where: { id: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("richiesta di registrazione", () => {
  it("stessa risposta, stesso disegno dei contatori e niente di scritto prima del lavoro rimandato, nei quattro casi", async () => {
    const a = await addresses();
    const answers: unknown[] = [];
    const shapes: string[][] = [];
    for (const kind of KINDS) {
      const ip = ipOf();
      const before = await buckets("register:%");
      answers.push(await requestRegistration({ name: "Mario Rossi", email: a[kind], organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip }, defer));
      shapes.push(shape(before, await buckets("register:%"), a[kind], ip));
    }
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    expect(shapes[0]).toHaveLength(5);
    // Prima del lavoro rimandato: nessuna riga e nessuna email, in nessuno dei quattro casi.
    for (const kind of KINDS) expect(await pendingRows(a[kind])).toHaveLength(0);
    expect(mails().filter((m) => m.includes(prefix))).toHaveLength(0);

    await settle();
    // Dopo: cio' che per natura va a una persona sola. Un indirizzo nuovo ha riga e link, gli altri solo la mail che spiega.
    expect(await pendingRows(a.nuovo)).toHaveLength(1);
    expect(mailOnly(mailsTo(a.nuovo)[0]!)).toMatchObject({ link: true, sola: false, invito: false });
    for (const kind of ["attivo", "disattivato"] as const) {
      expect(await pendingRows(a[kind])).toHaveLength(0);
      expect(mailOnly(mailsTo(a[kind])[0]!)).toMatchObject({ link: false, sola: true });
    }
    expect(await pendingRows(a.invito)).toHaveLength(0);
    expect(mailOnly(mailsTo(a.invito)[0]!)).toMatchObject({ link: false, invito: true });
  });

  it("controllo di massima sui tempi (non una prova): nessun caso si stacca dagli altri di un ordine di grandezza", async () => {
    const a = await addresses();
    const time = async (email: string) => {
      const ip = ipOf();
      const t = performance.now();
      await requestRegistration({ name: "Mario Rossi", email, organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip }, defer);
      return performance.now() - t;
    };
    const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
    const medians: number[] = [];
    for (const kind of KINDS) {
      const samples: number[] = [];
      for (let i = 0; i < 3; i++) {
        await rateLimitReset(`register:email:${a[kind]}`);
        await rateLimitReset(`register:email:day:${a[kind]}`);
        samples.push(await time(a[kind]));
      }
      medians.push(median(samples));
    }
    // Come rapporto (con un minimo assoluto per i tempi minuscoli): nessun caso e' di un ordine di grandezza sopra gli altri.
    expect(Math.max(...medians)).toBeLessThan(Math.max(10 * Math.min(...medians), 50));
  });
});

describe("rinvio del link", () => {
  async function expiredRequest(email: string): Promise<string> {
    await requestRegistration({ name: "Mario Rossi", email, organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip: ipOf() }, defer);
    await settle();
    const token = tokenIn(mailsTo(email)[0]!);
    await platformDb.pendingRegistration.update({ where: { email }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    return token;
  }

  it("quattro link scaduti, il cui indirizzo nel frattempo e' nuovo, ha un account (attivo o no) o un invito: stessa risposta, stesso disegno, niente prima del differito", async () => {
    // Quattro indirizzi nuovi che chiedono la registrazione; poi tre di loro cambiano stato, uno resta com'e'.
    const a = { nuovo: emailOf("nuovo"), attivo: emailOf("attivo"), disattivato: emailOf("off"), invito: emailOf("inv") };
    const tokens = {} as Record<Kind, string>;
    for (const kind of KINDS) tokens[kind] = await expiredRequest(a[kind]);
    for (const [kind, isActive] of [["attivo", true], ["disattivato", false]] as const) {
      const user = await platformDb.user.create({ data: { name: kind, email: a[kind], passwordHash, isActive } });
      userIds.push(user.id);
    }
    await platformDb.invitation.create({
      data: { organizationId: orgId, name: "Invitato", invitedById: "nessuno", email: a.invito, tokenHash: hashToken(randomUUID()), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const mailsBefore = mails().length;

    const answers: unknown[] = [];
    const shapes: string[][] = [];
    for (const kind of KINDS) {
      const before = await buckets("register:%");
      answers.push(await resendRegistration(tokens[kind], defer));
      shapes.push(shape(before, await buckets("register:%"), a[kind], "nessun-ip"));
    }
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    expect(shapes[0]).toHaveLength(2);
    // Prima del differito: nessun token nuovo (gli hash sono quelli di prima) e nessuna email in piu'.
    for (const kind of KINDS) expect((await pendingRows(a[kind]))[0]!.tokenHash).toBe(hashToken(tokens[kind]));
    expect(mails()).toHaveLength(mailsBefore);

    await settle();
    // Dopo: solo l'indirizzo ancora libero riceve un link nuovo; gli altri la mail che spiega, senza link.
    expect((await pendingRows(a.nuovo))[0]!.tokenHash).not.toBe(hashToken(tokens.nuovo));
    expect(mailOnly(mailsTo(a.nuovo)[1]!)).toMatchObject({ link: true });
    for (const kind of ["attivo", "disattivato"] as const) {
      expect((await pendingRows(a[kind]))[0]!.tokenHash).toBe(hashToken(tokens[kind]));
      expect(mailOnly(mailsTo(a[kind])[1]!)).toMatchObject({ link: false, sola: true });
    }
    expect(mailOnly(mailsTo(a.invito)[1]!)).toMatchObject({ link: false, invito: true });
  });

  it("un link sconosciuto o ancora valido riceve la stessa risposta e non manda nulla", async () => {
    const email = emailOf("valido");
    await requestRegistration({ name: "Mario Rossi", email, organizationName: "Acme", invoicingMode: "azienda", acceptTerms: "on", ip: ipOf() }, defer);
    await settle();
    const valid = tokenIn(mailsTo(email)[0]!);
    const before = mails().length;
    expect(await resendRegistration(valid, defer)).toEqual({ ok: true });
    expect(await resendRegistration("x".repeat(43), defer)).toEqual({ ok: true });
    await settle();
    expect(mails()).toHaveLength(before);
  });
});

describe("recupero password", () => {
  it("stessa risposta e stesso disegno dei contatori; token ed email solo per l'account attivo, e solo dopo la risposta", async () => {
    const a = await addresses();
    const answers: unknown[] = [];
    const shapes: string[][] = [];
    for (const kind of KINDS) {
      const ip = ipOf();
      const before = await buckets("pwreset:%");
      answers.push(await requestPasswordReset({ email: a[kind], ip }, defer));
      shapes.push(shape(before, await buckets("pwreset:%"), a[kind], ip));
    }
    expect(answers).toEqual(Array(4).fill({ ok: true }));
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    expect(shapes[0]).toHaveLength(2);
    expect(await platformDb.passwordResetToken.count({ where: { user: { email: { startsWith: prefix } } } })).toBe(0);
    expect(mails().filter((m) => m.includes(prefix))).toHaveLength(0);

    await settle();
    expect(mailsTo(a.attivo)).toHaveLength(1);
    expect(await platformDb.passwordResetToken.count({ where: { user: { email: a.attivo } } })).toBe(1);
    for (const kind of ["nuovo", "disattivato", "invito"] as const) expect(mailsTo(a[kind])).toHaveLength(0);
  });
});

describe("login", () => {
  it("password sbagliata, account inesistente, disattivato e invito pendente: stesso esito, stesso disegno dei contatori", async () => {
    const a = await addresses();
    const results: unknown[] = [];
    const shapes: string[][] = [];
    for (const kind of KINDS) {
      currentIp = ipOf();
      const before = await buckets("login:%");
      const form = new FormData();
      form.set("email", a[kind]);
      // Il disattivato ha la password giusta: deve fallire lo stesso, con la stessa frase.
      form.set("password", kind === "disattivato" ? PASSWORD : "password-sbagliata-1");
      results.push(await loginAction({}, form));
      shapes.push(shape(before, await buckets("login:%"), a[kind], currentIp));
    }
    expect(results).toEqual(Array(4).fill({ error: "Email o password non validi." }));
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    expect(shapes[0]).toHaveLength(2);
  });

  it("senza nessuna riga o email scritta dal tentativo", async () => {
    const a = await addresses();
    currentIp = ipOf();
    const form = new FormData();
    form.set("email", a.nuovo);
    form.set("password", "password-sbagliata-1");
    await loginAction({}, form);
    expect(await platformDb.user.count({ where: { email: a.nuovo } })).toBe(0);
    expect(mails().filter((m) => m.includes(prefix))).toHaveLength(0);
  });
});

describe("inviti e creazione diretta oltre il tetto", () => {
  const VAGUE = "Non è possibile usare questo indirizzo";

  async function ownerOf(organizationId: string, name: string): Promise<AuthUser> {
    const user = await platformDb.user.create({
      data: { name: `ZIntegTest ${name}`, email: emailOf(name), memberships: { create: { organizationId, role: Role.owner } } },
    });
    userIds.push(user.id);
    return { id: user.id, role: Role.owner, isActive: true };
  }

  async function existing(label: string, isActive: boolean): Promise<string> {
    const email = emailOf(label);
    userIds.push((await platformDb.user.create({ data: { name: label, email, isActive } })).id);
    return email;
  }

  const outcome = (p: Promise<unknown>) =>
    p.then(
      () => "creato",
      (e: unknown) => (e instanceof ConflictError ? e.message : `errore: ${String(e)}`),
    );

  it.each([
    ["invito", (owner: AuthUser, email: string) => createInvitation(owner, { name: "Invitato", email, role: "member" })],
    [
      "creazione diretta",
      (owner: AuthUser, email: string) => createUserWithPassword(owner, { name: "Creato", email, password: "Password-Lunga-123", role: "member" }),
    ],
  ])("%s: dopo cinque risposte chiare, account attivo e disattivato ricevono la stessa frase vaga e il registro la annota una volta", async (_label, attempt) => {
    const org = (await createTestOrganization({ data: { name: `ZIntegTest Enum tetto ${tag} ${counter++}` } })).id;
    orgIds.push(org);
    const owner = await ownerOf(org, "owner");
    await rateLimitReset(`email-probe:${org}`);
    await rateLimitReset(`email-probe-logged:${org}`);
    const run = (email: string) => withOrganization(org, () => outcome(attempt(owner, email)));

    const clear: string[] = [];
    for (let i = 0; i < 5; i++) clear.push(await run(await existing(`chiaro${i}`, i % 2 === 0)));
    expect(new Set(clear).size).toBe(1);
    expect(clear[0]).not.toBe(VAGUE);

    const attivo = await run(await existing("oltre-attivo", true));
    const disattivato = await run(await existing("oltre-off", false));
    expect(attivo).toBe(VAGUE);
    expect(disattivato).toBe(VAGUE);
    expect(await platformDb.auditLog.count({ where: { organizationId: org, action: "user.email_probe_limited" } })).toBe(1);
    expect(mails().filter((m) => m.includes(prefix))).toHaveLength(0);
  });
});
