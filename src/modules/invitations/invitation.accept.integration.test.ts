import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { verifyPassword } from "@/lib/auth/password";
import { withOrganization } from "@/lib/organization-context";
import { rateLimitReset } from "@/lib/rate-limit";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Accettazione dell'invito con password sul database vero: nasce utente, membership con il ruolo
 * e i permessi dell'invito, l'invito passa ad accettato. Provati i casi in cui non deve nascere
 * nulla (scaduto, revocato, usato, email gia' registrata, azienda bloccata, posti finiti, password
 * debole) e le gare (due accettazioni insieme; un account creato nello stesso istante).
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { login } from "@/modules/users/user.service";
import { acceptInvitationWithPassword, peekInvitation } from "./invitation.accept";
import { createInvitation, resendInvitation } from "./invitation.service";

const tag = randomUUID().slice(0, 8);
const PASSWORD = "Password123";
let A = "";
let B = "";
let owner: AuthUser;
let n = 0;
const userIds: string[] = [];
const orgIds: string[] = [];

const emailOf = () => `acc-${tag}-${n++}@test.local`;

async function seedUser(email: string, organizationId: string, role: Role = Role.member) {
  const id = `u-zinteg-acc-${randomUUID()}`;
  await platformDb.user.create({
    data: { id, name: "Utente", email, memberships: { create: { organizationId, role } } },
  });
  userIds.push(id);
  return id;
}

/** Invito pending scritto direttamente, con un token noto. */
async function invite(
  over: {
    email?: string;
    name?: string;
    role?: Role;
    moduleAccess?: { module: string; level: string }[];
    status?: "pending" | "accepted" | "revoked";
    expiresAt?: Date;
    organizationId?: string;
    invitedById?: string;
  } = {},
) {
  const token = generateToken();
  const email = over.email ?? emailOf();
  const row = await platformDb.invitation.create({
    data: {
      organizationId: over.organizationId ?? A,
      email,
      name: over.name ?? "Mario Rossi",
      role: over.role ?? Role.member,
      moduleAccess: over.moduleAccess ?? [],
      tokenHash: hashToken(token),
      status: over.status ?? "pending",
      expiresAt: over.expiresAt ?? new Date(Date.now() + 7 * 86_400_000),
      invitedById: over.invitedById ?? owner.id,
    },
  });
  return { token, email, id: row.id };
}

const usersWithEmail = (email: string) =>
  platformDb.user.count({ where: { email } });
const membershipsWithEmail = (email: string) =>
  platformDb.membership.count({ where: { user: { email } } });
const statusOf = async (id: string) => (await platformDb.invitation.findUniqueOrThrow({ where: { id } })).status;

async function setSubscription(organizationId: string, data: Record<string, unknown>) {
  await platformDb.subscription.update({ where: { organizationId }, data });
  invalidateEntitlements(organizationId);
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", "https://app.example.it");
  vi.stubEnv("SMTP_HOST", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
  A = (await createTestOrganization({ data: { name: `ZIntegTest Accetta A ${tag}` } })).id;
  B = (await createTestOrganization({ data: { name: `ZIntegTest Accetta B ${tag}` } })).id;
  orgIds.push(A, B);
  owner = { id: await seedUser(`owner-${tag}@test.local`, A, Role.owner), role: Role.owner, isActive: true };
  await platformDb.user.update({ where: { id: owner.id }, data: { name: "Anna Owner" } });
}, 60_000);

afterEach(async () => {
  await platformDb.invitation.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  // Gli utenti nati dall'accettazione (non seminati a mano).
  const born = await platformDb.user.findMany({ where: { email: { startsWith: `acc-${tag}-` } }, select: { id: true } });
  const ids = born.map((u) => u.id);
  await platformDb.membership.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.user.deleteMany({ where: { id: { in: ids } } });
  await setSubscription(A, { status: "active", trialEndsAt: null, userLimitOverride: -1 });
  await rateLimitReset(`invite:actor:${owner.id}`);
  await rateLimitReset(`invite:org:${A}`);
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`invite:%${tag}%`}`;
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await disconnectDb();
}, 60_000);

describe("accettazione normale", () => {
  it("nasce l'utente con membership, ruolo e permessi dell'invito; l'invito e' accettato; poi si fa il login", async () => {
    const { token, email, id } = await invite({
      role: Role.admin,
      moduleAccess: [
        { module: "quotes", level: "write" },
        { module: "invoices", level: "read" },
      ],
    });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: true, email });

    const user = await platformDb.user.findUniqueOrThrow({
      where: { email },
      include: { profile: true, memberships: { include: { moduleAccess: true } } },
    });
    expect(user).toMatchObject({ name: "Mario Rossi", isActive: true, passwordChangedAt: null, isServiceAccount: false });
    expect(user.profile).not.toBeNull();
    expect(await verifyPassword(PASSWORD, user.passwordHash!)).toBe(true);
    expect(user.memberships).toHaveLength(1);
    const m = user.memberships[0]!;
    expect(m).toMatchObject({ organizationId: A, role: "admin", invoiceCurrentYear: new Date().getFullYear() });
    expect(m.moduleAccess.map((g) => ({ module: g.module, level: g.level, organizationId: g.organizationId, updatedById: g.updatedById })).sort((a, b) => a.module.localeCompare(b.module))).toEqual([
      { module: "invoices", level: "read", organizationId: A, updatedById: owner.id },
      { module: "quotes", level: "write", organizationId: A, updatedById: owner.id },
    ]);

    const invitation = await platformDb.invitation.findUniqueOrThrow({ where: { id } });
    expect(invitation).toMatchObject({ status: "accepted", acceptedUserId: user.id });
    expect(invitation.acceptedAt).toBeInstanceOf(Date);

    // Le righe nate con platformDb sono visibili al client app dell'azienda A (RLS) e non a B.
    const seenInA = await withOrganization(A, () => prisma.userModuleAccess.count({ where: { membershipId: m.id } }));
    const seenInB = await withOrganization(B, () => prisma.userModuleAccess.count({ where: { membershipId: m.id } }));
    expect([seenInA, seenInB]).toEqual([2, 0]);

    // Dopo l'accettazione si entra con le credenziali scelte, nell'azienda dell'invito.
    expect((await login({ email, password: PASSWORD })).organizationId).toBe(A);

    // Registro dell'azienda: a nome del nuovo utente, senza il token ne' il suo hash.
    const audit = await platformDb.auditLog.findMany({ where: { organizationId: A, action: "invitation.accepted" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ userId: user.id, entityType: "Invitation", entityId: id });
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(JSON.stringify(audit)).not.toContain(hashToken(token));
  });

  it("l'invito creato dal servizio si accetta con il token del link", async () => {
    const email = emailOf();
    const { link } = await withOrganization(A, () =>
      createInvitation(owner, { name: "Luisa", email: ` ${email.toUpperCase()} `, role: "member", moduleAccess: [{ module: "quotes", level: "read" }] }),
    );
    const token = /invito\/([\w-]{43})/.exec(link!)![1]!;
    expect(await peekInvitation(token)).toMatchObject({ state: "valid", email, organizationName: `ZIntegTest Accetta A ${tag}`, inviterName: "Anna Owner", role: "member" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: true, email });
    expect((await login({ email, password: PASSWORD })).organizationId).toBe(A);
  });

  it("il nome scelto da chi accetta sostituisce quello dell'invito", async () => {
    const { token, email } = await invite();
    await acceptInvitationWithPassword({ token, password: PASSWORD, name: "  Mario R.  " });
    expect((await platformDb.user.findUniqueOrThrow({ where: { email } })).name).toBe("Mario R.");
  });

  it.each(["Mario\nBcc: x@y.it", "Visita http://truffa.example", "www.truffa.example"])(
    "con la password, un nome scelto non ammesso (%j) e' un errore di campo e l'invito resta in attesa",
    async (name) => {
      const { token, email, id } = await invite();
      expect(await acceptInvitationWithPassword({ token, password: PASSWORD, name })).toEqual({ ok: false, state: "invalid_name" });
      expect(await platformDb.user.count({ where: { email } })).toBe(0);
      expect((await platformDb.invitation.findUniqueOrThrow({ where: { id } })).status).toBe("pending");
    },
  );

  it("un invito senza permessi per modulo crea la membership senza righe di permesso", async () => {
    const { token, email } = await invite();
    await acceptInvitationWithPassword({ token, password: PASSWORD });
    const m = await platformDb.membership.findFirstOrThrow({ where: { user: { email } }, include: { moduleAccess: true } });
    expect(m.moduleAccess).toEqual([]);
  });
});

describe("l'invito non vale piu'", () => {
  it("un invito usato non si accetta due volte: un solo utente", async () => {
    const { token, email } = await invite();
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toMatchObject({ ok: true });
    expect(await acceptInvitationWithPassword({ token, password: "AltraPassword1" })).toEqual({ ok: false, state: "used" });
    expect(await peekInvitation(token)).toEqual({ state: "used" });
    expect(await usersWithEmail(email)).toBe(1);
    expect(await verifyPassword(PASSWORD, (await platformDb.user.findUniqueOrThrow({ where: { email } })).passwordHash!)).toBe(true);
  });

  it("un invito scaduto e' rifiutato e non nasce nessuno", async () => {
    const { token, email, id } = await invite({ expiresAt: new Date(Date.now() - 1000) });
    expect(await peekInvitation(token)).toEqual({ state: "expired" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "expired" });
    expect(await usersWithEmail(email)).toBe(0);
    expect(await statusOf(id)).toBe("pending");
  });

  it("un invito revocato e' rifiutato e non nasce nessuno", async () => {
    const { token, email } = await invite({ status: "revoked" });
    expect(await peekInvitation(token)).toEqual({ state: "revoked" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "revoked" });
    expect(await usersWithEmail(email)).toBe(0);
  });

  it("token sconosciuto: solo 'invalid', per la pagina e per l'accettazione", async () => {
    const stranger = generateToken();
    expect(await peekInvitation(stranger)).toEqual({ state: "invalid" });
    expect(await acceptInvitationWithPassword({ token: stranger, password: PASSWORD })).toEqual({ ok: false, state: "invalid" });
    expect(await acceptInvitationWithPassword({ token: 42, password: PASSWORD })).toEqual({ ok: false, state: "invalid" });
  });

  it("l'hash del token non e' un token: presentarlo non apre l'invito", async () => {
    const { token } = await invite();
    expect(await acceptInvitationWithPassword({ token: hashToken(token), password: PASSWORD })).toEqual({ ok: false, state: "invalid" });
  });

  it("l'invito scade tra la lettura e la presa: la presa atomica lo rifiuta", async () => {
    const { token, email, id } = await invite();
    // Si scade dopo che il service ha controllato: simulato spostando la scadenza a ridosso, poi nel passato.
    await platformDb.invitation.update({ where: { id }, data: { expiresAt: new Date(Date.now() + 40) } });
    await new Promise((r) => setTimeout(r, 80));
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "expired" });
    expect(await usersWithEmail(email)).toBe(0);
  });
});

describe("gare", () => {
  it("due accettazioni nello stesso istante: un utente, una membership, l'altra riceve 'used'", async () => {
    const { token, email, id } = await invite({ moduleAccess: [{ module: "quotes", level: "write" }] });
    const results = await Promise.all([
      acceptInvitationWithPassword({ token, password: PASSWORD }),
      acceptInvitationWithPassword({ token, password: PASSWORD }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, state: "used" }]);
    expect(await usersWithEmail(email)).toBe(1);
    expect(await membershipsWithEmail(email)).toBe(1);
    expect(await platformDb.userModuleAccess.count({ where: { membership: { user: { email } } } })).toBe(1);
    expect(await statusOf(id)).toBe("accepted");
    expect(await platformDb.auditLog.count({ where: { organizationId: A, action: "invitation.accepted" } })).toBe(1);
  });

  it("quattro accettazioni insieme: sempre una sola riuscita e nessun errore non gestito", async () => {
    const { token, email } = await invite();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => acceptInvitationWithPassword({ token, password: PASSWORD })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.state === "used")).toBe(true);
    expect(await membershipsWithEmail(email)).toBe(1);
  });

  it("un account con la stessa email creato nello stesso istante: uno solo vince, mai un 500 ne' una seconda membership", async () => {
    const { token, email, id } = await invite();
    const other = `u-zinteg-acc-${randomUUID()}`;
    userIds.push(other);
    const [accepted, created] = await Promise.all([
      acceptInvitationWithPassword({ token, password: PASSWORD }),
      platformDb.user
        .create({ data: { id: other, name: "Altrove", email, memberships: { create: { organizationId: B, role: Role.member } } } })
        .then(() => true, () => false),
    ]);
    expect(await usersWithEmail(email)).toBe(1);
    expect(await membershipsWithEmail(email)).toBe(1);
    if (accepted.ok) {
      expect(created).toBe(false);
      expect(await statusOf(id)).toBe("accepted");
    } else {
      expect(created).toBe(true);
      expect(accepted).toEqual({ ok: false, state: "email_taken" });
      expect(await statusOf(id)).toBe("pending");
    }
  });
});

describe("email gia' registrata", () => {
  it("un account creato nel frattempo (anche in un'altra azienda): email_taken, nessuna seconda membership, invito pending", async () => {
    const { token, email, id } = await invite();
    await seedUser(email, B);
    expect(await peekInvitation(token)).toEqual({ state: "email_taken" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "email_taken" });
    expect(await usersWithEmail(email)).toBe(1);
    expect(await membershipsWithEmail(email)).toBe(1);
    expect(await platformDb.membership.count({ where: { organizationId: A, user: { email } } })).toBe(0);
    expect(await statusOf(id)).toBe("pending");
  });

  it("anche un account disattivato o eliminato blocca l'accettazione", async () => {
    const off = await invite();
    await platformDb.user.update({ where: { id: await seedUser(off.email, B) }, data: { isActive: false } });
    expect(await acceptInvitationWithPassword({ token: off.token, password: PASSWORD })).toEqual({ ok: false, state: "email_taken" });
    const gone = await invite();
    await platformDb.user.update({ where: { id: await seedUser(gone.email, B) }, data: { deletedAt: new Date() } });
    expect(await acceptInvitationWithPassword({ token: gone.token, password: PASSWORD })).toEqual({ ok: false, state: "email_taken" });
  });
});

describe("azienda non disponibile", () => {
  it("azienda bloccata: unavailable, l'invito resta pending e non nasce nessuno; sbloccata, si accetta", async () => {
    const { token, email, id } = await invite();
    await setSubscription(A, { status: "suspended" });
    expect(await peekInvitation(token)).toEqual({ state: "unavailable", reason: "locked" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(email)).toBe(0);
    expect(await statusOf(id)).toBe("pending");

    await setSubscription(A, { status: "active" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toMatchObject({ ok: true });
  });

  it("prova scaduta: l'azienda e' bloccata anche se la riga dice ancora 'trial'", async () => {
    const { token, email } = await invite();
    await setSubscription(A, { status: "trial", trialEndsAt: new Date(Date.now() - 60 * 86_400_000) });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(email)).toBe(0);
  });

  it("posti finiti nel frattempo: unavailable; liberato un posto si accetta; il posto preso da un altro blocca il successivo", async () => {
    const seats = await platformDb.user.count({
      where: { isActive: true, isServiceAccount: false, deletedAt: null, memberships: { some: { organizationId: A } } },
    });
    const first = await invite();
    const second = await invite();

    await setSubscription(A, { userLimitOverride: seats });
    expect(await peekInvitation(first.token)).toEqual({ state: "unavailable", reason: "seats" });
    expect(await acceptInvitationWithPassword({ token: first.token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(first.email)).toBe(0);

    await setSubscription(A, { userLimitOverride: seats + 1 });
    expect(await acceptInvitationWithPassword({ token: first.token, password: PASSWORD })).toMatchObject({ ok: true });
    // Il posto e' stato preso: il secondo invito, ancora valido, non trova piu' spazio.
    expect(await acceptInvitationWithPassword({ token: second.token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await statusOf(second.id)).toBe("pending");
  });
});

describe("chi ha invitato non puo' piu' farlo", () => {
  const inviterOf = (id: string) => ({ invitedById: id });

  it("disattivato: unavailable, l'invito resta pending; riattivato, si accetta", async () => {
    const co = await seedUser(`co-${tag}-a@test.local`, A, Role.owner);
    const { token, email, id } = await invite({ role: Role.owner, ...inviterOf(co) });
    await platformDb.user.update({ where: { id: co }, data: { isActive: false } });
    expect(await peekInvitation(token)).toEqual({ state: "unavailable", reason: "inviter" });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(email)).toBe(0);
    expect(await statusOf(id)).toBe("pending");

    await platformDb.user.update({ where: { id: co }, data: { isActive: true } });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toMatchObject({ ok: true });
  });

  it("declassato da owner ad admin: l'invito da owner non vale piu', quello da member si", async () => {
    const co = await seedUser(`co-${tag}-b@test.local`, A, Role.owner);
    const asOwner = await invite({ role: Role.owner, ...inviterOf(co) });
    const asMember = await invite({ role: Role.member, ...inviterOf(co) });
    await platformDb.membership.updateMany({ where: { userId: co, organizationId: A }, data: { role: Role.admin } });
    expect(await acceptInvitationWithPassword({ token: asOwner.token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(asOwner.email)).toBe(0);
    expect(await statusOf(asOwner.id)).toBe("pending");
    expect(await acceptInvitationWithPassword({ token: asMember.token, password: PASSWORD })).toMatchObject({ ok: true });
  });

  it("declassato a member: nemmeno un invito da member vale", async () => {
    const co = await seedUser(`co-${tag}-c@test.local`, A, Role.admin);
    const { token, email } = await invite({ role: Role.member, ...inviterOf(co) });
    await platformDb.membership.updateMany({ where: { userId: co, organizationId: A }, data: { role: Role.member } });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(email)).toBe(0);
  });

  it("eliminato o uscito dall'azienda: unavailable", async () => {
    const gone = await seedUser(`co-${tag}-d@test.local`, A, Role.owner);
    const left = await seedUser(`co-${tag}-e@test.local`, A, Role.owner);
    const a = await invite(inviterOf(gone));
    const b = await invite(inviterOf(left));
    await platformDb.user.update({ where: { id: gone }, data: { deletedAt: new Date() } });
    await platformDb.membership.deleteMany({ where: { userId: left } });
    expect(await acceptInvitationWithPassword({ token: a.token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await acceptInvitationWithPassword({ token: b.token, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(a.email)).toBe(0);
    expect(await usersWithEmail(b.email)).toBe(0);
  });

  it("il rinvio di un owner rende valido l'invito: chi rinvia diventa chi invita", async () => {
    const co = await seedUser(`co-${tag}-g@test.local`, A, Role.owner);
    const coActor: AuthUser = { id: co, role: Role.owner, isActive: true };
    const email = emailOf();
    const { link, invitation } = await withOrganization(A, () =>
      createInvitation(coActor, { name: "Luisa", email, role: "member", moduleAccess: [{ module: "quotes", level: "read" }] }),
    );
    const oldToken = /invito\/([\w-]{43})/.exec(link!)![1]!;
    await platformDb.user.update({ where: { id: co }, data: { isActive: false } });
    expect(await peekInvitation(oldToken)).toEqual({ state: "unavailable", reason: "inviter" });
    expect(await acceptInvitationWithPassword({ token: oldToken, password: PASSWORD })).toEqual({ ok: false, state: "unavailable" });
    expect(await usersWithEmail(email)).toBe(0);

    const resent = await withOrganization(A, () => resendInvitation(owner, invitation.id));
    expect(resent.invitation.invitedByName).toBe("Anna Owner");
    expect((await platformDb.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).invitedById).toBe(owner.id);
    const newToken = /invito\/([\w-]{43})/.exec(resent.link!)![1]!;
    expect(await peekInvitation(oldToken)).toEqual({ state: "invalid" });
    expect(await acceptInvitationWithPassword({ token: newToken, password: PASSWORD })).toEqual({ ok: true, email });
    const membership = await platformDb.membership.findFirstOrThrow({
      where: { organizationId: A, user: { email } },
      include: { moduleAccess: true },
    });
    expect(membership.role).toBe(Role.member);
    expect(membership.moduleAccess.map((g) => [g.module, g.level])).toEqual([["quotes", "read"]]);
  });

  it("un admin che ha invitato un member puo' essere ancora quello giusto", async () => {
    const admin = await seedUser(`co-${tag}-f@test.local`, A, Role.admin);
    const { token } = await invite({ role: Role.member, ...inviterOf(admin) });
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toMatchObject({ ok: true });
  });
});

describe("password e peek", () => {
  it("password debole o non testuale: rifiutata e l'invito non si consuma", async () => {
    const { token, email, id } = await invite();
    for (const password of ["corta", "", undefined, 12345678]) {
      expect(await acceptInvitationWithPassword({ token, password })).toEqual({ ok: false, state: "weak_password" });
    }
    expect(await usersWithEmail(email)).toBe(0);
    expect(await statusOf(id)).toBe("pending");
    expect(await acceptInvitationWithPassword({ token, password: PASSWORD })).toMatchObject({ ok: true });
  });

  it("peek di un invito valido porta solo cio' che serve alla pagina e non consuma l'invito", async () => {
    const { token, email, id } = await invite({ name: "Giulia Verdi" });
    const peek = await peekInvitation(token);
    expect(peek).toEqual({
      state: "valid",
      organizationName: `ZIntegTest Accetta A ${tag}`,
      inviterName: "Anna Owner",
      name: "Giulia Verdi",
      email,
      role: "member",
    });
    expect(await statusOf(id)).toBe("pending");
    expect(await usersWithEmail(email)).toBe(0);
  });
});
