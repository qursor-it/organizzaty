import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { batch, disconnectDb, platformDb, prisma, setSupportWriteGuardForTests, transaction } from "@/lib/db";
import { SupportReadOnlyError } from "@/lib/errors";
import { withOrganization, withSupportAuditExemption } from "@/lib/organization-context";
import { seedSupportWorld, type SupportWorld } from "@/tests/integration/support-world";

const { jar, auth } = vi.hoisted(() => ({ jar: new Map<string, string>(), auth: vi.fn() }));
vi.mock("next/headers", async () => {
  const { makeCookieStore } = await import("@/tests/integration/support-world");
  return { headers: vi.fn(async () => new Headers()), cookies: vi.fn(async () => makeCookieStore(jar)) };
});
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { SUPPORT_COOKIE } from "./support.constants";
import { clearSupportCache } from "./support.session";
import { clearEndedSessions } from "./support.session.service";

/**
 * Livelli (a) e (b) della sola lettura: ciascuno regge da solo. Il livello (c) e' nel test del middleware.
 */

let world: SupportWorld;

beforeAll(async () => {
  world = await seedSupportWorld();
}, 60_000);

afterAll(async () => {
  setSupportWriteGuardForTests(true);
  await world.cleanup();
  await disconnectDb();
});

beforeEach(() => {
  jar.clear();
  clearSupportCache();
  clearEndedSessions();
  setSupportWriteGuardForTests(true);
  auth.mockResolvedValue(world.session());
  jar.set("authjs.session-token", "sessione-prova");
  jar.set(SUPPORT_COOKIE, world.cookie());
});

const attempts: [string, () => Promise<unknown>][] = [
  ["create", () => prisma.tag.create({ data: { name: "no" } })],
  ["update", () => prisma.tag.updateMany({ where: {}, data: { color: "red" } })],
  ["delete", () => prisma.tag.deleteMany({ where: {} })],
  ["SQL grezzo", () => prisma.$executeRaw`UPDATE "Tag" SET "color" = 'red'`],
  ["SQL grezzo non sicuro", () => prisma.$executeRawUnsafe(`DELETE FROM "Tag"`)],
  ["batch", () => batch([prisma.tag.create({ data: { name: "no" } })])],
  ["transaction", () => transaction((tx) => tx.tag.create({ data: { name: "no" } }))],
];

describe("sola lettura: livello (b), l'estensione Prisma", () => {
  it.each(attempts)("%s e' rifiutato con SupportReadOnlyError", async (_name, run) => {
    await expect(run()).rejects.toBeInstanceOf(SupportReadOnlyError);
    await expect(run()).rejects.toMatchObject({ httpStatus: 409, message: "Sei in modalità supporto: sola lettura" });
  });

  it("una lettura passa, anche dentro transaction()", async () => {
    await expect(prisma.tag.findMany()).resolves.toEqual(expect.any(Array));
    await expect(transaction((tx) => tx.tag.findMany())).resolves.toEqual(expect.any(Array));
  });
});

describe("sola lettura: livello (a), Postgres, con il livello (b) spento", () => {
  it.each(attempts)("%s fallisce con 25006", async (_name, run) => {
    setSupportWriteGuardForTests(false);
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).not.toBeNull();
    expect(error).not.toBeInstanceOf(SupportReadOnlyError);
    expect(JSON.stringify(error) + String(error)).toMatch(/25006|read-only/i);
  });

  it("senza cookie di supporto scrive normalmente (nessuna sola lettura per gli altri)", async () => {
    jar.delete(SUPPORT_COOKIE);
    const tag = await prisma.tag.create({ data: { name: `normale-${Date.now()}` } });
    await prisma.tag.delete({ where: { id: tag.id } });
  });

  it("un contesto esplicito resta in sola lettura; solo le scritture d'audit di ingresso e uscita sono esenti", async () => {
    await expect(withOrganization(world.adminOrgId, () => prisma.tag.create({ data: { name: "esplicito" } }))).rejects.toBeInstanceOf(
      SupportReadOnlyError,
    );
    const row = await withOrganization(world.adminOrgId, () =>
      withSupportAuditExemption(() => prisma.tag.create({ data: { name: `esente-${Date.now()}` } })),
    );
    await withOrganization(world.adminOrgId, () => withSupportAuditExemption(() => prisma.tag.delete({ where: { id: row.id } })));
  });
});

describe("sola lettura: l'audit non cresce", () => {
  it("nessuna riga di registro durante i tentativi di scrittura", async () => {
    const count = () => platformDb.auditLog.count({ where: { organizationId: { in: world.orgIds } } });
    const before = await count();
    for (const [, run] of attempts) await run().catch(() => undefined);
    expect(await count()).toBe(before);
  });
});
