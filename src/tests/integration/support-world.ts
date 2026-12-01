import { randomUUID } from "node:crypto";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { signSupportCookie, type SupportCookiePayload } from "@/modules/support/support.cookie";
import { createTestOrganization, deleteTestOrganizations, enableSupportAccess } from "@/tests/integration/organizations";

/**
 * Il mondo di prova della sessione di supporto (task 15): un'azienda cliente con il suo owner e un
 * consenso vivo, un'azienda "gestore" con un amministratore della piattaforma (flag e TOTP
 * confermato), e un utente di un'altra azienda. Il cookie si firma con `AUTH_SECRET`.
 */
export const HOUR = 3_600_000;
export const TEST_SECRET = "test-secret-support";

export interface SupportWorld {
  clientOrgId: string;
  adminOrgId: string;
  otherOrgId: string;
  adminId: string;
  ownerId: string;
  otherUserId: string;
  grantId: string;
  userIds: string[];
  orgIds: string[];
  /** Un cookie valido; `over` ne cambia i campi. */
  cookie(over?: Partial<SupportCookiePayload>): string;
  /** La sessione NextAuth dell'amministratore. */
  session(over?: Record<string, unknown>): { user: Record<string, unknown> };
  cleanup(): Promise<void>;
}

export async function seedSupportWorld(): Promise<SupportWorld> {
  process.env.AUTH_SECRET = TEST_SECRET;
  const tag = randomUUID().slice(0, 8);
  const clientOrg = await createTestOrganization({ data: { name: `ZIntegTest Supporto Cliente ${tag}` } });
  const adminOrg = await createTestOrganization({ data: { name: `ZIntegTest Supporto Gestore ${tag}` } });
  const otherOrg = await createTestOrganization({ data: { name: `ZIntegTest Supporto Altro ${tag}` } });
  await enableSupportAccess(clientOrg.id);
  const userIds: string[] = [];
  const user = async (name: string, organizationId: string, role: Role) => {
    const id = `u-zinteg-sup15-${randomUUID()}`;
    await platformDb.user.create({
      data: { id, name, email: `${id}@test.local`, isActive: true, memberships: { create: { organizationId, role } } },
    });
    userIds.push(id);
    return id;
  };
  const adminId = await user("Operatore Prova", adminOrg.id, Role.owner);
  const ownerId = await user("Owner Cliente", clientOrg.id, Role.owner);
  const otherUserId = await user("Utente Altrove", otherOrg.id, Role.owner);
  await platformDb.platformAdmin.create({ data: { userId: adminId, grantedBy: "test" } });
  await platformDb.userTotp.create({
    data: { userId: adminId, secretEncrypted: "x", confirmedAt: new Date(Date.now() - 20 * HOUR) },
  });
  const grant = await platformDb.supportAccessGrant.create({
    data: {
      organizationId: clientOrg.id,
      grantedById: ownerId,
      grantedAt: new Date(),
      expiresAt: new Date(Date.now() + 72 * HOUR),
    },
  });
  const world: SupportWorld = {
    clientOrgId: clientOrg.id,
    adminOrgId: adminOrg.id,
    otherOrgId: otherOrg.id,
    adminId,
    ownerId,
    otherUserId,
    grantId: grant.id,
    userIds,
    orgIds: [clientOrg.id, adminOrg.id, otherOrg.id],
    cookie: (over = {}) =>
      signSupportCookie(
        {
          adminId,
          organizationId: clientOrg.id,
          grantId: grant.id,
          sid: randomUUID(),
          exp: Date.now() + 8 * HOUR,
          ...over,
        },
        TEST_SECRET,
      ),
    session: (over = {}) => ({
      user: { id: adminId, mfa: true, issuedAt: Date.now() - HOUR, organizationId: adminOrg.id, ...over },
    }),
    async cleanup() {
      // PlatformAuditLog e' append-only: le sue righe di prova restano (senza FK, non bloccano niente).
      await platformDb.auditLog.deleteMany({ where: { organizationId: { in: world.orgIds } } });
      await platformDb.supportAccessGrant.deleteMany({ where: { organizationId: { in: world.orgIds } } });
      await platformDb.userTotp.deleteMany({ where: { userId: adminId } });
      await platformDb.platformAdmin.deleteMany({ where: { userId: adminId } });
      await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
      await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
      await deleteTestOrganizations({ where: { id: { in: world.orgIds } } });
    },
  };
  return world;
}

/** L'archivio dei cookie per il mock di `next/headers` (vedi i test della sessione di supporto). */
export function makeCookieStore(jar: Map<string, string>) {
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) as string } : undefined),
    has: (name: string) => jar.has(name),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    delete: (name: string) => void jar.delete(name),
    set: (nameOrCookie: string | { name: string; value: string; maxAge?: number }, value?: string) => {
      if (typeof nameOrCookie === "string") jar.set(nameOrCookie, value ?? "");
      else if (nameOrCookie.maxAge === 0 || nameOrCookie.value === "") jar.delete(nameOrCookie.name);
      else jar.set(nameOrCookie.name, nameOrCookie.value);
    },
  };
}
