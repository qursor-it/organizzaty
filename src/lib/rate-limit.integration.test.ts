import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient, Role } from "@/generated/prisma/client";
import { withOrganization } from "@/lib/organization-context";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { pruneRateLimitBuckets, rateLimit, rateLimitReset } from "./rate-limit";

/**
 * Il rate limit sul database vero. Le "istanze" sono due moduli `rate-limit` caricati a parte,
 * ognuno col suo client Prisma e la sua memoria: condividono solo la tabella `RateLimitBucket`,
 * come due repliche dell'app.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const url = process.env.DATABASE_URL_PLATFORM ?? process.env.DATABASE_URL;
const clients: PrismaClient[] = [];
type RateLimitModule = typeof import("./rate-limit");

async function newInstance(): Promise<RateLimitModule> {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 5 }) });
  clients.push(client);
  vi.resetModules();
  vi.doMock("@/lib/db", () => ({ platformDb: client }));
  return import("./rate-limit");
}

const prefix = `zinteg-rl:${Math.random().toString(36).slice(2)}:`;
let n = 0;
const nextKey = () => `${prefix}${++n}`;
let A = "";
const userId = "u-zinteg-rl";

beforeAll(async () => {
  A = (await createTestOrganization({ data: { name: "ZIntegTest RateLimit A" } })).id;
  await platformDb.user.upsert({
    where: { id: userId },
    create: { id: userId, name: "RL", email: "u-zinteg-rl@test.local" },
    update: {},
  });
  await platformDb.membership.create({ data: { organizationId: A, userId, role: Role.owner } });
}, 60_000);

afterEach(() => {
  vi.doUnmock("@/lib/db");
});

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${prefix + "%"}`;
  await platformDb.membership.deleteMany({ where: { userId } });
  await platformDb.user.deleteMany({ where: { id: userId } });
  await deleteTestOrganizations({ where: { id: { in: [A] } } });
  await Promise.all(clients.map((c) => c.$disconnect()));
  await disconnectDb();
});

describe("rate limit condiviso", () => {
  it("la tabella e' UNLOGGED", async () => {
    const rows = await platformDb.$queryRaw<{ relpersistence: string }[]>`
      SELECT relpersistence::text AS relpersistence FROM pg_class
      WHERE relname = 'RateLimitBucket' AND relnamespace = current_schema()::regnamespace`;
    expect(rows[0]?.relpersistence).toBe("u");
  });

  it("due istanze si passano il conteggio: scatta alla quarta chiamata, non alla settima", async () => {
    const a = await newInstance();
    const b = await newInstance();
    const key = nextKey();
    const esiti = [
      await a.rateLimit(key, 3, 60_000),
      await b.rateLimit(key, 3, 60_000),
      await a.rateLimit(key, 3, 60_000),
      await b.rateLimit(key, 3, 60_000),
    ];
    expect(esiti.map((e) => e.ok)).toEqual([true, true, true, false]);
    expect(esiti[3].retryAfterMs).toBeGreaterThan(0);
    expect((await a.rateLimit(key, 3, 60_000)).ok).toBe(false);
  });

  it("60 chiamate concorrenti con limite 10 danno esattamente 10 ok", async () => {
    const a = await newInstance();
    const b = await newInstance();
    const key = nextKey();
    const esiti = await Promise.all(
      Array.from({ length: 60 }, (_, i) => (i % 2 ? a : b).rateLimit(key, 10, 60_000)),
    );
    expect(esiti.filter((e) => e.ok)).toHaveLength(10);
  });

  it("la finestra scaduta riparte da 1", async () => {
    const key = nextKey();
    const t0 = Date.now();
    expect((await rateLimit(key, 1, 1000, t0)).ok).toBe(true);
    expect((await rateLimit(key, 1, 1000, t0 + 500)).ok).toBe(false);
    expect((await rateLimit(key, 1, 1000, t0 + 1001)).ok).toBe(true);
    expect((await rateLimit(key, 1, 1000, t0 + 1100)).ok).toBe(false);
  });

  it("rateLimitReset azzera per tutte le istanze", async () => {
    const a = await newInstance();
    const b = await newInstance();
    const key = nextKey();
    await a.rateLimit(key, 1, 60_000);
    expect((await b.rateLimit(key, 1, 60_000)).ok).toBe(false);
    await a.rateLimitReset(key);
    expect((await b.rateLimit(key, 1, 60_000)).ok).toBe(true);
  });

  it("pruneRateLimitBuckets cancella solo i bucket scaduti", async () => {
    const scaduto = nextKey();
    const vivo = nextKey();
    const t0 = Date.now();
    await rateLimit(scaduto, 5, 1000, t0 - 5000);
    await rateLimit(vivo, 5, 60_000, t0);
    expect(await pruneRateLimitBuckets(t0)).toBeGreaterThanOrEqual(1);
    const left = await platformDb.$queryRaw<{ key: string }[]>`
      SELECT "key" FROM "RateLimitBucket" WHERE "key" IN (${scaduto}, ${vivo})`;
    expect(left.map((r) => r.key)).toEqual([vivo]);
  });

  it("un'azienda bloccata non ferma il rate limit (login, rotte pubbliche)", async () => {
    await platformDb.subscription.update({
      where: { organizationId: A },
      data: { status: "trial", trialEndsAt: new Date(Date.now() - 86_400_000) },
    });
    invalidateEntitlements(A);
    // La guardia c'e': una scrittura d'azienda e' rifiutata...
    await expect(withOrganization(A, () => prisma.tag.create({ data: { name: "zinteg-rl", color: "#000000" } }))).rejects.toMatchObject({
      httpStatus: 402,
    });
    // ...ma il rate limit, con e senza contesto, passa e conta.
    const key = nextKey();
    expect((await rateLimit(key, 2, 60_000)).ok).toBe(true);
    expect((await withOrganization(A, () => rateLimit(key, 2, 60_000))).ok).toBe(true);
    expect((await rateLimit(key, 2, 60_000)).ok).toBe(false);
    await rateLimitReset(key);
  });
});
