import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { hashToken } from "@/lib/auth/token-hash";
import { OrganizationLockedError, RateLimitedError, UserLimitError, ConflictError, NotFoundError, PermissionDeniedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Inviti sul database vero e con lo stub SMTP: creazione, rinvio, revoca, elenco. L'invio e'
 * reale (nodemailer verso lo stub); solo il guasto dell'SMTP si simula, con un aggancio sul mailer.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const mailHook = vi.hoisted(() => ({ override: null as null | ((message: unknown) => unknown) }));
vi.mock("@/modules/mailer/mailer.service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/mailer/mailer.service")>();
  return {
    ...real,
    sendMail: (message: Parameters<typeof real.sendMail>[0]) =>
      mailHook.override ? mailHook.override(message) : real.sendMail(message),
  };
});

import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import {
  createInvitation,
  EmailAlreadyRegisteredError,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from "./invitation.service";

const tag = randomUUID().slice(0, 8);
let A = "";
let B = "";
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
let n = 0;
let owner: AuthUser;
let admin: AuthUser;
let ownerB: AuthUser;
const userIds: string[] = [];
const orgIds: string[] = [];

const inA = <T>(fn: () => Promise<T>) => withOrganization(A, fn);
const inB = <T>(fn: () => Promise<T>) => withOrganization(B, fn);
const emailOf = () => `invitato-${tag}-${n++}@test.local`;
const input = (over: Record<string, unknown> = {}) => ({ name: "Mario Rossi", email: emailOf(), role: "member", ...over });

/** Le email arrivate allo stub, decodificate dal quoted-printable. */
function mails(): string[] {
  return readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="));
}
const tokenIn = (eml: string) => /invito\/([\w-]{43})/.exec(eml)![1]!;
function lastTokenTo(email: string): string {
  const found = mails().filter((m) => m.includes(email));
  return tokenIn(found[found.length - 1]!);
}

async function seedUser(over: { email?: string; isActive?: boolean; deletedAt?: Date; name?: string } = {}, organizationId = A, role: Role = Role.member) {
  const id = `u-zinteg-inv-${randomUUID()}`;
  await platformDb.user.create({
    data: {
      id,
      name: over.name ?? "Utente",
      email: over.email ?? `${id}@test.local`,
      isActive: over.isActive ?? true,
      deletedAt: over.deletedAt ?? null,
      memberships: { create: { organizationId, role } },
    },
  });
  userIds.push(id);
  return id;
}

/** Utenti attivi dell'azienda A che occupano un posto (gli account macchina no). */
const activeSeats = () =>
  platformDb.user.count({
    where: { isActive: true, isServiceAccount: false, deletedAt: null, memberships: { some: { organizationId: A } } },
  });

async function setSubscription(organizationId: string, data: Record<string, unknown>) {
  await platformDb.subscription.update({ where: { organizationId }, data });
  invalidateEntitlements(organizationId);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "inv-"));
  stub = await startSmtpStub({ dir });
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String(stub.port));
  vi.stubEnv("SMTP_SECURE", "false");
  vi.stubEnv("SMTP_USER", "u");
  vi.stubEnv("SMTP_PASSWORD", "p");
  vi.stubEnv("MAIL_FROM", "noreply@qursor.it");
  vi.stubEnv("APP_URL", "https://app.example.it");
  vi.spyOn(console, "info").mockImplementation(() => {});
  A = (await createTestOrganization({ data: { name: `ZIntegTest Inviti A ${tag}` } })).id;
  B = (await createTestOrganization({ data: { name: `ZIntegTest Inviti B ${tag}` } })).id;
  orgIds.push(A, B);
  owner = { id: await seedUser({ name: "Anna Owner" }, A, Role.owner), role: Role.owner, isActive: true };
  admin = { id: await seedUser({ name: "Bruno Admin" }, A, Role.admin), role: Role.admin, isActive: true };
  ownerB = { id: await seedUser({ name: "Carla Altrove" }, B, Role.owner), role: Role.owner, isActive: true };
}, 60_000);

beforeEach(() => {
  mailHook.override = null;
});

afterEach(async () => {
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await setSubscription(A, { status: "active", trialEndsAt: null, userLimitOverride: -1 });
  await platformDb.organization.update({ where: { id: A }, data: { signupSource: "platform" } });
  // Ogni prova parte con i contatori degli inviti a zero: i limiti sono provati nei loro test.
  for (const key of [`invite:actor:${owner.id}`, `invite:actor:${admin.id}`, `invite:org:${A}`, `invite:org:${B}`]) {
    await rateLimitReset(key);
  }
  for (const f of readdirSync(dir)) rmSync(join(dir, f));
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`invite:%${tag}%`} OR "key" LIKE ${`invite:org:${A}`} OR "key" LIKE ${`invite:org:${B}`} OR "key" LIKE 'invite:actor:u-zinteg-inv-%'`;
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await disconnectDb();
}, 60_000);

describe("creazione", () => {
  it("crea un invito pending a 7 giorni, senza il token in chiaro nel database, e lo spedisce davvero", async () => {
    const data = input({ email: `  Mario-${tag}@Rossi.IT `, moduleAccess: [{ module: "quotes", level: "write" }] });
    const { invitation, link } = await inA(() => createInvitation(owner, data));
    const email = `mario-${tag}@rossi.it`;
    expect(invitation.email).toBe(email);
    expect(invitation.status).toBe("pending");
    expect(invitation.invitedByName).toBe("Anna Owner");
    expect(invitation.moduleAccess).toEqual([{ module: "quotes", level: "write" }]);
    expect(invitation.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(link).toBeNull(); // l'SMTP e' configurato

    const rows = await platformDb.invitation.findMany({ where: { organizationId: A } });
    expect(rows).toHaveLength(1);
    const token = lastTokenTo(email);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0]!.tokenHash).toBe(hashToken(token));
    expect(rows[0]!.organizationId).toBe(A);
    expect(rows[0]!.invitedById).toBe(owner.id);

    // L'email e' arrivata allo stub, all'indirizzo normalizzato, con il nome di chi invita e dell'azienda.
    expect(invitation.emailSentAt).toBeInstanceOf(Date);
    expect(invitation.emailError).toBeNull();
    expect(rows[0]!.emailSentAt).not.toBeNull();
    const eml = mails()[0]!;
    expect(eml).toContain(email);
    expect(eml).toContain("Anna Owner");
    expect(eml).toContain(`ZIntegTest Inviti A ${tag}`);
    expect(eml).toContain(`https://app.example.it/invito/${token}`);
  });

  it("reinvitare la stessa email revoca il vecchio invito: uno solo pending, il vecchio token non vale piu'", async () => {
    const email = emailOf();
    await inA(() => createInvitation(owner, input({ email })));
    const oldToken = lastTokenTo(email);
    await inA(() => createInvitation(owner, input({ email: email.toUpperCase() })));
    const rows = await platformDb.invitation.findMany({ where: { organizationId: A }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["revoked", "pending"]);
    expect(rows[0]!.tokenHash).toBe(hashToken(oldToken));
    expect(rows[1]!.tokenHash).not.toBe(hashToken(oldToken));
    expect(rows[1]!.tokenHash).toBe(hashToken(lastTokenTo(email)));
  });

  it("due inviti insieme per la stessa email lasciano un solo pending (indice unico parziale)", async () => {
    const email = emailOf();
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, () => inA(() => createInvitation(owner, input({ email })))),
    );
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") {
        expect(r.reason).toBeInstanceOf(ConflictError);
        expect((r.reason as Error).message).toContain("invito in attesa");
      }
    }
    const pending = await platformDb.invitation.count({ where: { organizationId: A, email, status: "pending" } });
    expect(pending).toBe(1);
  });

  it("email con un account esistente, anche con le maiuscole diverse, disattivato o eliminato: errore chiaro, nessun invito", async () => {
    const live = `mixed-${tag}-live@test.local`;
    const off = `off-${tag}@test.local`;
    const gone = `gone-${tag}@test.local`;
    await seedUser({ email: live });
    await seedUser({ email: off, isActive: false });
    await seedUser({ email: gone, deletedAt: new Date() });
    for (const email of [live.toLowerCase(), live.toUpperCase(), ` ${off.toUpperCase()} `, gone]) {
      const error = await inA(() => createInvitation(owner, input({ email }))).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EmailAlreadyRegisteredError);
      expect((error as Error).message).toContain("ha già un account su Organizzaty");
    }
    // Anche l'owner di un'altra azienda: l'email e' unica in tutta la piattaforma.
    const other = (await platformDb.user.findUniqueOrThrow({ where: { id: ownerB.id } })).email;
    await expect(inA(() => createInvitation(owner, input({ email: other })))).rejects.toBeInstanceOf(EmailAlreadyRegisteredError);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
    expect(mails()).toHaveLength(0);
  });

  it("posti pieni all'invio: UserLimitError, nessun invito; un posto in piu' e riesce", async () => {
    const seats = await activeSeats();
    await setSubscription(A, { userLimitOverride: seats });
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(UserLimitError);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
    expect(mails()).toHaveLength(0);
    await setSubscription(A, { userLimitOverride: seats + 1 });
    await expect(inA(() => createInvitation(owner, input()))).resolves.toBeDefined();
  });

  it("gli inviti pending non occupano un posto all'invio (si controllano all'accettazione)", async () => {
    await setSubscription(A, { userLimitOverride: (await activeSeats()) + 1 });
    await inA(() => createInvitation(owner, input()));
    await inA(() => createInvitation(owner, input()));
    expect(await platformDb.invitation.count({ where: { organizationId: A, status: "pending" } })).toBe(2);
  });

  it("azienda bloccata: nessun invito e nessuna email", async () => {
    await setSubscription(A, { status: "trial", trialEndsAt: new Date(Date.now() - 86_400_000) });
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(OrganizationLockedError);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
    expect(mails()).toHaveLength(0);
  });

  it("azienda bloccata: nemmeno rinvio e revoca", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input()));
    await setSubscription(A, { status: "trial", trialEndsAt: new Date(Date.now() - 86_400_000) });
    await expect(inA(() => resendInvitation(owner, invitation.id))).rejects.toBeInstanceOf(OrganizationLockedError);
    await expect(inA(() => revokeInvitation(owner, invitation.id))).rejects.toBeInstanceOf(OrganizationLockedError);
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).status).toBe("pending");
  });

  it("un admin non puo' invitare come owner ne' dare moduli: nessun invito", async () => {
    await expect(inA(() => createInvitation(admin, input({ role: "owner" })))).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      inA(() => createInvitation(admin, input({ moduleAccess: [{ module: "quotes", level: "read" }] }))),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
    // Un member semplice e' invitabile da un admin.
    await expect(inA(() => createInvitation(admin, input()))).resolves.toBeDefined();
  });

  it("rate limit: la 21a richiesta in un'ora dello stesso attore e' rifiutata con 429", async () => {
    const busy: AuthUser = { id: await seedUser({ name: "Dora Indaffarata" }, A, Role.owner), role: Role.owner, isActive: true };
    for (let i = 0; i < 20; i++) await inA(() => createInvitation(busy, input()));
    const error = await inA(() => createInvitation(busy, input())).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).httpStatus).toBe(429);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(20);
  }, 60_000);

  it("rate limit sull'indirizzo: la 4a volta in un giorno e' rifiutata", async () => {
    const email = emailOf();
    // Tre inviti riusciti; il quarto supera il limite per destinatario (ogni invito revoca il precedente).
    for (let i = 0; i < 3; i++) await inA(() => createInvitation(owner, input({ email })));
    await expect(inA(() => createInvitation(owner, input({ email })))).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe("limite dell'azienda nelle prove nate da registrazione", () => {
  const fromSignup = async (status: "trial" | "active") => {
    await platformDb.organization.update({ where: { id: A }, data: { signupSource: "self_registration" } });
    await setSubscription(A, { status, trialEndsAt: status === "trial" ? new Date(Date.now() + 7 * 86_400_000) : null });
  };
  /** Porta il contatore del giorno dell'azienda a `count` senza spedire posta. */
  const usedToday = async (count: number) => {
    for (let i = 0; i < count; i++) await rateLimit(`invite:org:${A}`, 1000, 86_400_000);
  };

  it("registrazione + trial: dieci inviti vanno, l'undicesimo e' rifiutato", async () => {
    await fromSignup("trial");
    for (let i = 0; i < 10; i++) await inA(() => createInvitation(owner, input()));
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(RateLimitedError);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(10);
  }, 60_000);

  it("passando ad active il limite e' 100 e il conteggio del giorno non si azzera", async () => {
    await fromSignup("trial");
    await usedToday(10);
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(RateLimitedError);
    await fromSignup("active");
    await expect(inA(() => createInvitation(owner, input()))).resolves.toBeDefined();
    await usedToday(87); // 10 + 1 (rifiutato, conta) + 1 + 87 = 99
    await expect(inA(() => createInvitation(owner, input()))).resolves.toBeDefined(); // 100
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(RateLimitedError);
  }, 60_000);

  it("self_registration senza riga di abbonamento: limite basso (10), dalla parte prudente", async () => {
    const orphan = (await platformDb.organization.create({ data: { name: `ZIntegTest Inviti Orfana ${tag}`, signupSource: "self_registration" } })).id;
    try {
      const { isOpenSignupTrial } = await import("./invitation.repository");
      expect(await withOrganization(orphan, () => isOpenSignupTrial(orphan))).toBe(true);
    } finally {
      await platformDb.organization.delete({ where: { id: orphan } });
    }
  });

  it("azienda creata dal pannello in prova: il limite e' 100", async () => {
    await setSubscription(A, { status: "trial", trialEndsAt: new Date(Date.now() + 7 * 86_400_000) });
    await usedToday(10);
    await expect(inA(() => createInvitation(owner, input()))).resolves.toBeDefined();
    await usedToday(89); // 10 + 1 + 89 = 100
    await expect(inA(() => createInvitation(owner, input()))).rejects.toBeInstanceOf(RateLimitedError);
  }, 60_000);

  it.each([
    ["a capo", "Mario\nBcc: x@y.it"],
    ["carattere di controllo", "Mario\u0007Rossi"],
    ["indirizzo http", "Visita http://truffa.example"],
    ["indirizzo www", "www.truffa.example"],
  ])("il nome dell'invitato con %s e' rifiutato", async (_label, name) => {
    await expect(inA(() => createInvitation(owner, input({ name })))).rejects.toThrow(/caratteri non ammessi|indirizzi web/);
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
  });
});

describe("invio dell'email", () => {
  it("l'SMTP che fallisce non fa fallire l'invito: emailError valorizzato, status pending", async () => {
    mailHook.override = async () => ({ status: "failed", reason: "ETIMEDOUT" });
    const { invitation, link } = await inA(() => createInvitation(owner, input()));
    expect(invitation.status).toBe("pending");
    expect(invitation.emailSentAt).toBeNull();
    expect(invitation.emailError).toBe("ETIMEDOUT");
    expect(link).toBeNull();
    const row = await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    expect(row.emailError).toBe("ETIMEDOUT");
    expect(row.status).toBe("pending");
  });

  it("un SMTP che non risponde (stub chiuso) lascia l'invito con l'errore, senza token nel messaggio", async () => {
    const closed = await startSmtpStub({ dir: tmpdir(), mode: "close" });
    const { createMailer } = await import("@/modules/mailer/mailer.service");
    const broken = createMailer({
      env: { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(closed.port), SMTP_SECURE: "false", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "n@q.it" },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    mailHook.override = (message) => broken.sendMail(message as Parameters<typeof broken.sendMail>[0]);
    try {
      const { invitation } = await inA(() => createInvitation(owner, input()));
      expect(invitation.status).toBe("pending");
      expect(invitation.emailError).toBeTruthy();
      expect(invitation.emailError).not.toMatch(/invito\//);
    } finally {
      await closed.close();
    }
  });

  it("senza SMTP configurato il link torna una volta, e l'elenco non lo porta; con SMTP configurato no", async () => {
    vi.stubEnv("SMTP_HOST", "");
    const first = await inA(() => createInvitation(owner, input()));
    expect(first.link).toMatch(/^https:\/\/app\.example\.it\/invito\/[\w-]{43}$/);
    expect(first.invitation.emailSentAt).toBeNull();
    expect(first.invitation.emailError).toBe("Invio email non configurato");
    const token = first.link!.split("/").pop()!;
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: first.invitation.id } })).tokenHash).toBe(hashToken(token));
    expect(mails()).toHaveLength(0);
    expect(JSON.stringify(await inA(() => listInvitations(owner)))).not.toContain(token);

    vi.stubEnv("SMTP_HOST", "127.0.0.1");
    const second = await inA(() => createInvitation(owner, input()));
    expect(second.link).toBeNull();
  });

  it("senza APP_URL l'invito non nasce: messaggio chiaro", async () => {
    vi.stubEnv("APP_URL", "");
    try {
      const error = await inA(() => createInvitation(owner, input())).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as Error).message).toContain("APP_URL");
      expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(0);
    } finally {
      vi.stubEnv("APP_URL", "https://app.example.it");
    }
  });
});

describe("rinvio e revoca", () => {
  it("rinviare revoca il vecchio token e ne crea uno nuovo sulla stessa riga", async () => {
    const email = emailOf();
    const { invitation } = await inA(() => createInvitation(owner, input({ email })));
    const oldToken = lastTokenTo(email);
    const before = await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    await platformDb.invitation.update({ where: { id: invitation.id }, data: { expiresAt: new Date(Date.now() + 3600_000) } });

    const resent = await inA(() => resendInvitation(owner, invitation.id));
    const newToken = lastTokenTo(email);
    expect(newToken).not.toBe(oldToken);
    expect(mails()).toHaveLength(2);
    expect(resent.invitation.id).toBe(invitation.id);
    expect(resent.invitation.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(resent.invitation.emailSentAt).not.toBeNull();

    // Il vecchio token non corrisponde piu' a nessun invito, il nuovo si'.
    expect(await platformDb.invitation.findUnique({ where: { tokenHash: hashToken(oldToken) } })).toBeNull();
    const row = await platformDb.invitation.findUniqueOrThrow({ where: { tokenHash: hashToken(newToken) } });
    expect(row.id).toBe(invitation.id);
    expect(row.status).toBe("pending");
    expect(before.tokenHash).toBe(hashToken(oldToken));
    expect(await platformDb.invitation.count({ where: { organizationId: A } })).toBe(1);
  });

  it("senza SMTP il rinvio restituisce il link nuovo", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input()));
    vi.stubEnv("SMTP_HOST", "");
    const { link } = await inA(() => resendInvitation(owner, invitation.id));
    const row = await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    expect(row.tokenHash).toBe(hashToken(link!.split("/").pop()!));
  });

  it("un invito scaduto ma pending si puo' rinviare e torna valido", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input()));
    await platformDb.invitation.update({ where: { id: invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await inA(() => listInvitations(owner)))[0]!.status).toBe("expired");
    const { invitation: renewed } = await inA(() => resendInvitation(owner, invitation.id));
    expect(renewed.status).toBe("pending");
  });

  it("revoca: pending -> revoked; un invito accettato non si revoca ne' si rinvia", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input()));
    await inA(() => revokeInvitation(owner, invitation.id));
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).status).toBe("revoked");
    await expect(inA(() => resendInvitation(owner, invitation.id))).rejects.toBeInstanceOf(ConflictError);

    const { invitation: second } = await inA(() => createInvitation(owner, input()));
    await platformDb.invitation.update({ where: { id: second.id }, data: { status: "accepted", acceptedAt: new Date() } });
    await expect(inA(() => revokeInvitation(owner, second.id))).rejects.toBeInstanceOf(ConflictError);
    await expect(inA(() => resendInvitation(owner, second.id))).rejects.toBeInstanceOf(ConflictError);
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("accepted");
  });

  it("un admin non rinvia un invito da owner", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input({ role: "owner" })));
    const before = await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    await expect(inA(() => resendInvitation(admin, invitation.id))).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).tokenHash).toBe(before.tokenHash);
  });
});

describe("audit", () => {
  it("creazione, rinvio e revoca lasciano una riga ciascuno, mai con il token ne' l'hash", async () => {
    const email = emailOf();
    const { invitation } = await inA(() => createInvitation(owner, input({ email })));
    const t1 = lastTokenTo(email);
    await inA(() => resendInvitation(owner, invitation.id));
    const t2 = lastTokenTo(email);
    await inA(() => revokeInvitation(owner, invitation.id));

    const logs = await platformDb.auditLog.findMany({ where: { organizationId: A, entityType: "Invitation" }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => l.action)).toEqual(["invitation.sent", "invitation.resent", "invitation.revoked"]);
    expect(logs.every((l) => l.entityId === invitation.id && l.userId === owner.id)).toBe(true);
    expect(logs[0]!.after).toEqual({ email, role: "member" });
    const serialized = JSON.stringify(logs);
    for (const secret of [t1, t2, hashToken(t1), hashToken(t2)]) expect(serialized).not.toContain(secret);
  });
});

describe("elenco e isolamento tra aziende (RLS)", () => {
  it("l'elenco ha stato, scadenza, chi ha invitato ed esito dell'email, e non il token", async () => {
    const email = emailOf();
    await inA(() => createInvitation(owner, input({ email })));
    await inA(() => createInvitation(admin, input()));
    const list = await inA(() => listInvitations(owner));
    expect(list).toHaveLength(2);
    expect(list.map((i) => i.invitedByName).sort()).toEqual(["Anna Owner", "Bruno Admin"]);
    expect(list.every((i) => i.status === "pending" && i.emailSentAt !== null)).toBe(true);
    expect(JSON.stringify(list)).not.toContain(lastTokenTo(email));
    expect(Object.keys(list[0]!)).not.toContain("tokenHash");
  });

  it("un'altra azienda non vede ne' revoca ne' rinvia gli inviti di questa", async () => {
    const { invitation } = await inA(() => createInvitation(owner, input()));
    expect(await inB(() => listInvitations(ownerB))).toEqual([]);
    await expect(inB(() => revokeInvitation(ownerB, invitation.id))).rejects.toBeInstanceOf(NotFoundError);
    await expect(inB(() => resendInvitation(ownerB, invitation.id))).rejects.toBeInstanceOf(NotFoundError);
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).status).toBe("pending");
    expect(mails()).toHaveLength(1);
  });

  it("un member non vede gli inviti", async () => {
    const member: AuthUser = { id: "member-x", role: Role.member, isActive: true };
    await expect(inA(() => listInvitations(member))).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
