import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb } from "@/lib/db";
import { ConflictError } from "@/lib/errors";
import { rateLimitReset } from "@/lib/rate-limit";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Utenti su piattaforma (C1, task 3), sul database vero: l'unicita' dell'email non distingue le
 * maiuscole ne' lo stato, il candidato del service account esclude gli eliminati, e la creazione
 * mette utente, profilo e membership nell'azienda indicata e in nessun'altra.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

import { createInvitation } from "@/modules/invitations/invitation.service";
import { createServiceAccount, createUserWithPassword } from "./user.service";
import { createMemberUser, findAccountIdByEmail, findServiceAccountCandidate } from "./user.platform";

const tag = randomUUID().slice(0, 8);
const userIds: string[] = [];
const orgIds: string[] = [];
let A = "";
let B = "";
let ownerA: AuthUser;
let ownerB: AuthUser;

const email = (name: string) => `zinteg.platform.${tag}.${name}@test.local`;

async function seed(name: string, extra: { isActive?: boolean; deletedAt?: Date } = {}) {
  const user = await platformDb.user.create({ data: { name: `ZIntegTest ${name}`, email: email(name), ...extra } });
  userIds.push(user.id);
  return user.id;
}

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: `ZIntegTest UP A ${tag}` } })).id;
  B = (await createTestOrganization({ data: { name: `ZIntegTest UP B ${tag}` } })).id;
  orgIds.push(A, B);
  const owner = await platformDb.user.create({
    data: { name: "ZIntegTest owner", email: email("owner"), memberships: { create: { organizationId: A, role: Role.owner } } },
  });
  userIds.push(owner.id);
  ownerA = { id: owner.id, role: Role.owner, isActive: true };
  const ownerBRow = await platformDb.user.create({
    data: { name: "ZIntegTest owner B", email: email("ownerb"), memberships: { create: { organizationId: B, role: Role.owner } } },
  });
  userIds.push(ownerBRow.id);
  ownerB = { id: ownerBRow.id, role: Role.owner, isActive: true };
});

afterEach(async () => {
  await platformDb.userModuleAccess.deleteMany({ where: { membership: { organizationId: { in: orgIds } } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
});

afterAll(async () => {
  await platformDb.userModuleAccess.deleteMany({ where: { membership: { organizationId: { in: orgIds } } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  const extra = await platformDb.user.findMany({
    where: { email: { contains: `zinteg.platform.${tag}` } },
    select: { id: true },
  });
  const ids = [...new Set([...userIds, ...extra.map((u) => u.id)])];
  await platformDb.userProfile.deleteMany({ where: { userId: { in: ids } } });
  await platformDb.membership.deleteMany({ where: { OR: [{ userId: { in: ids } }, { organizationId: { in: orgIds } }] } });
  await platformDb.user.deleteMany({ where: { id: { in: ids } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await disconnectDb();
});

describe("unicita' dell'email su piattaforma", () => {
  it("trova l'account con le maiuscole e in qualunque stato", async () => {
    const attivo = await seed("attivo");
    const disattivato = await seed("disattivato", { isActive: false });
    const eliminato = await seed("eliminato", { deletedAt: new Date() });

    expect(await findAccountIdByEmail(email("attivo").toUpperCase())).toBe(attivo);
    expect(await findAccountIdByEmail(`  ${email("disattivato")} `)).toBe(disattivato);
    expect(await findAccountIdByEmail(email("eliminato"))).toBe(eliminato);
    expect(await findAccountIdByEmail(email("sconosciuto"))).toBeNull();
  });

  it("il candidato del service account esclude gli eliminati e porta il flag", async () => {
    const attivo = await seed("candidato");
    await seed("candidato-eliminato", { deletedAt: new Date() });

    expect(await findServiceAccountCandidate(email("candidato").toUpperCase())).toEqual({
      id: attivo,
      isServiceAccount: false,
    });
    expect(await findServiceAccountCandidate(email("candidato-eliminato"))).toBeNull();
    expect(await findServiceAccountCandidate(email("nessuno"))).toBeNull();
  });
});

describe("creazione di utente, profilo e membership", () => {
  it("createMemberUser scrive nell'azienda indicata e in nessun'altra, con email canonica", async () => {
    const { id } = await createMemberUser({
      organizationId: B,
      name: "ZIntegTest creato",
      email: email("creato").toUpperCase(),
      passwordHash: null,
      role: Role.admin,
      invoiceCurrentYear: 2031,
    });
    userIds.push(id);

    const user = await platformDb.user.findUniqueOrThrow({
      where: { id },
      select: { email: true, passwordHash: true, isServiceAccount: true, profile: { select: { userId: true } }, memberships: true },
    });
    expect(user.email).toBe(email("creato"));
    expect(user.passwordHash).toBeNull();
    expect(user.isServiceAccount).toBe(false);
    expect(user.profile).not.toBeNull();
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ organizationId: B, role: Role.admin, invoiceCurrentYear: 2031 });
  });

  it("un indirizzo gia' preso (anche in altro maiuscolo) e' un conflitto e non lascia righe", async () => {
    await seed("doppio");
    await expect(
      createMemberUser({
        organizationId: A,
        name: "ZIntegTest doppio",
        email: email("doppio").toUpperCase(),
        passwordHash: null,
        role: Role.member,
        invoiceCurrentYear: 2031,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await platformDb.membership.count({ where: { organizationId: A, user: { email: email("doppio") } } })).toBe(0);
  });

  it("createUserWithPassword crea nell'azienda del contesto e in nessun'altra", async () => {
    const created = await withOrganization(A, () =>
      createUserWithPassword(ownerA, {
        name: "ZIntegTest diretto",
        email: email("diretto").toUpperCase(),
        password: "Password-Lunga-123",
        role: "member",
      }),
    );
    userIds.push(created.id);

    expect(created.email).toBe(email("diretto"));
    const memberships = await platformDb.membership.findMany({ where: { userId: created.id } });
    expect(memberships.map((m) => m.organizationId)).toEqual([A]);
    expect(await platformDb.userProfile.count({ where: { userId: created.id } })).toBe(1);
  });

  it("il service account nasce senza password, marcato, con profilo e membership nell'azienda del contesto", async () => {
    const account = await withOrganization(B, () => createServiceAccount({ id: ownerA.id, role: Role.owner, isActive: true }));
    userIds.push(account.id);

    const row = await platformDb.user.findUniqueOrThrow({
      where: { id: account.id },
      select: { passwordHash: true, isServiceAccount: true, isActive: true, profile: { select: { userId: true } }, memberships: true },
    });
    expect(row).toMatchObject({ passwordHash: null, isServiceAccount: true, isActive: true });
    expect(row.profile).not.toBeNull();
    expect(row.memberships.map((m) => m.organizationId)).toEqual([B]);
  });
});

describe("M5: sondaggio degli indirizzi", () => {
  const CLEAR = "Email già registrata";
  const VAGUE = "Non è possibile usare questo indirizzo";

  beforeEach(async () => {
    await rateLimitReset(`email-probe:${A}`);
    await rateLimitReset(`email-probe:${B}`);
    await rateLimitReset(`email-probe-logged:${A}`);
    await rateLimitReset(`email-probe-logged:${B}`);
  });

  const probe = (inOrg: string, actor: AuthUser, address: string) =>
    withOrganization(inOrg, () =>
      createUserWithPassword(actor, { name: "ZIntegTest sonda", email: address, password: "Password-Lunga-123", role: "member" }),
    ).then(
      () => "creato",
      (e: unknown) => (e instanceof ConflictError ? e.message : `errore: ${String(e)}`),
    );

  it("i primi 5 indirizzi con account hanno il messaggio chiaro, il sesto quello vago, e il registro lo annota", async () => {
    for (let i = 0; i < 6; i++) await seed(`sonda${i}`);
    const risposte: string[] = [];
    for (let i = 0; i < 6; i++) risposte.push(await probe(A, ownerA, email(`sonda${i}`)));
    expect(risposte).toEqual([CLEAR, CLEAR, CLEAR, CLEAR, CLEAR, VAGUE]);

    const voci = await platformDb.auditLog.findMany({ where: { organizationId: A, action: "user.email_probe_limited" } });
    expect(voci).toHaveLength(1);
    expect(voci[0]).toMatchObject({ userId: ownerA.id, entityType: "User", entityId: ownerA.id });
    expect(JSON.stringify(voci[0])).not.toContain("zinteg.platform");
  });

  it("oltre il tetto il registro ha una sola voce per finestra, non una per tentativo", async () => {
    for (let i = 0; i < 9; i++) await seed(`finestra${i}`);
    await rateLimitReset(`email-probe-logged:${A}`);
    for (let i = 0; i < 9; i++) await probe(A, ownerA, email(`finestra${i}`));
    expect(await platformDb.auditLog.count({ where: { organizationId: A, action: "user.email_probe_limited" } })).toBe(1);
  });

  it("un altro owner ha il suo conteggio", async () => {
    for (let i = 0; i < 6; i++) await seed(`conteggio${i}`);
    for (let i = 0; i < 6; i++) await probe(A, ownerA, email(`conteggio${i}`));
    expect(await probe(B, ownerB, email("conteggio0"))).toBe(CLEAR);
  });

  it("la creazione riuscita e l'invito riuscito non contano", async () => {
    for (let i = 0; i < 3; i++) {
      const creato = await withOrganization(A, () =>
        createUserWithPassword(ownerA, {
          name: "ZIntegTest ok",
          email: email(`ok${i}`),
          password: "Password-Lunga-123",
          role: "member",
        }),
      );
      userIds.push(creato.id);
    }
    vi.stubEnv("APP_URL", "https://app.example.it");
    await withOrganization(A, () => createInvitation(ownerA, { name: "Invitato", email: email("invitato"), role: "member" }));
    vi.unstubAllEnvs();
    await platformDb.invitation.deleteMany({ where: { organizationId: A } });

    for (let i = 0; i < 5; i++) await seed(`dopo${i}`);
    const risposte: string[] = [];
    for (let i = 0; i < 5; i++) risposte.push(await probe(A, ownerA, email(`dopo${i}`)));
    expect(risposte).toEqual([CLEAR, CLEAR, CLEAR, CLEAR, CLEAR]);
  });

  it("anche l'invito a un indirizzo con account conta, e dopo il quinto la risposta e' vaga", async () => {
    vi.stubEnv("APP_URL", "https://app.example.it");
    const risposte: string[] = [];
    for (let i = 0; i < 6; i++) {
      await seed(`inv${i}`);
      risposte.push(
        await withOrganization(A, () => createInvitation(ownerA, { name: "Invitato", email: email(`inv${i}`), role: "member" })).then(
          () => "creato",
          (e: unknown) => (e instanceof ConflictError ? e.message : `errore: ${String(e)}`),
        ),
      );
    }
    vi.unstubAllEnvs();
    expect(risposte.slice(0, 5).every((r) => r.includes("ha già un account su Organizzaty"))).toBe(true);
    expect(risposte[5]).toBe(VAGUE);
  });
});
