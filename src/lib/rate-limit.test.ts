import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

const { queryRaw, executeRaw } = vi.hoisted(() => ({ queryRaw: vi.fn(), executeRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ platformDb: { $queryRaw: queryRaw, $executeRaw: executeRaw } }));

import { pruneRateLimitBuckets, rateLimit, rateLimitReset, resetRateLimitStateForTests } from "./rate-limit";

beforeEach(() => {
  resetRateLimitStateForTests();
  queryRaw.mockReset();
  executeRaw.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("rateLimit in memoria (RATE_LIMIT_STORE=memory)", () => {
  it("permette fino al limite e poi blocca", async () => {
    const key = `t1:${Math.random()}`;
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) {
      expect((await rateLimit(key, 3, 1000, t0)).ok).toBe(true);
    }
    const blocked = await rateLimit(key, 3, 1000, t0);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterMs).toBe(1000);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("riapre la finestra dopo windowMs", async () => {
    const key = `t2:${Math.random()}`;
    const t0 = 2_000_000;
    await rateLimit(key, 1, 1000, t0);
    expect((await rateLimit(key, 1, 1000, t0)).ok).toBe(false);
    expect((await rateLimit(key, 1, 1000, t0 + 1001)).ok).toBe(true);
  });

  it("reset azzera il contatore", async () => {
    const key = `t3:${Math.random()}`;
    const t0 = 3_000_000;
    await rateLimit(key, 1, 1000, t0);
    expect((await rateLimit(key, 1, 1000, t0)).ok).toBe(false);
    await rateLimitReset(key);
    expect((await rateLimit(key, 1, 1000, t0)).ok).toBe(true);
  });

  it("un tentativo oltre il limite non cambia il reset della finestra", async () => {
    const key = `t4:${Math.random()}`;
    await rateLimit(key, 1, 1000, 4_000_000);
    const a = await rateLimit(key, 1, 1000, 4_000_100);
    const b = await rateLimit(key, 1, 1000, 4_000_600);
    expect(a.retryAfterMs).toBe(900);
    expect(b.retryAfterMs).toBe(400);
  });
});

describe("rateLimit su database", () => {
  beforeEach(() => vi.stubEnv("RATE_LIMIT_STORE", "db"));

  it("ok quando il conteggio restituito e' dentro il limite", async () => {
    queryRaw.mockResolvedValue([{ count: 3, resetAt: BigInt(5_001_000) }]);
    expect(await rateLimit("k", 3, 1000, 5_000_000)).toEqual({ ok: true, retryAfterMs: 0 });
  });

  it("blocca oltre il limite con il tempo al reset", async () => {
    queryRaw.mockResolvedValue([{ count: 4, resetAt: BigInt(5_001_000) }]);
    expect(await rateLimit("k", 3, 1000, 5_000_400)).toEqual({ ok: false, retryAfterMs: 600 });
  });

  it("se la query lancia ripiega sulla memoria e non riprova subito", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    queryRaw.mockRejectedValue(new Error("connessione rifiutata"));
    expect((await rateLimit("k", 1, 1000, 6_000_000)).ok).toBe(true);
    expect((await rateLimit("k", 1, 1000, 6_000_000)).ok).toBe(false);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("reset e potatura cancellano sul database", async () => {
    executeRaw.mockResolvedValue(2);
    await rateLimitReset("k");
    expect(await pruneRateLimitBuckets(7_000_000)).toBe(2);
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });
});
