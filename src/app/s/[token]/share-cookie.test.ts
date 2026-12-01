import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { SHARE_ACCESS_TTL_MS, signShareAccess } from "@/lib/auth/share-access";

// `cookies()` vive nello scope di una richiesta Next: fuori lancia.
const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name)! } : undefined,
  }),
}));

import {
  clampShareAccessExp,
  readShareAccess,
  readShareAccessFromRequest,
  shareAccessMaxAge,
  shareCookiePath,
  SHARE_ACCESS_COOKIE,
} from "./share-cookie";

const SECRET = "secret-di-test";

/** Richiesta finta con un solo cookie: alla route serve solo `cookies.get`. */
function richiestaCon(value: string | undefined): NextRequest {
  return {
    cookies: {
      get: (name: string) =>
        name === SHARE_ACCESS_COOKIE && value !== undefined
          ? { name, value }
          : undefined,
    },
  } as unknown as NextRequest;
}

beforeEach(() => {
  cookieStore.clear();
  process.env.AUTH_SECRET = SECRET;
});

describe("scadenza dello sblocco", () => {
  const now = 1_700_000_000_000;

  it("senza scadenza della condivisione vale la durata dello sblocco", () => {
    expect(clampShareAccessExp(now, null)).toBe(now + SHARE_ACCESS_TTL_MS);
  });

  it("una scadenza lontana non allunga né accorcia lo sblocco", () => {
    const fraUnaSettimana = new Date(now + 7 * 24 * 60 * 60 * 1000);
    expect(clampShareAccessExp(now, fraUnaSettimana)).toBe(
      now + SHARE_ACCESS_TTL_MS,
    );
  });

  it("una scadenza vicina taglia lo sblocco: il cookie non sopravvive al link", () => {
    const fraDieciMinuti = new Date(now + 10 * 60 * 1000);
    expect(clampShareAccessExp(now, fraDieciMinuti)).toBe(fraDieciMinuti.getTime());
  });

  it("maxAge arrotonda per difetto e non va mai sotto zero", () => {
    expect(shareAccessMaxAge(now, now + 1999)).toBe(1);
    expect(shareAccessMaxAge(now, now - 5000)).toBe(0);
  });
});

describe("ambito del cookie", () => {
  it("è esattamente il link che l'ha emesso", () => {
    expect(shareCookiePath("abc123")).toBe("/s/abc123");
  });

  it("un token con caratteri speciali resta un path solo", () => {
    expect(shareCookiePath("a/b?c")).toBe("/s/a%2Fb%3Fc");
  });
});

describe("lettura dello sblocco", () => {
  const payload = { shareId: "share-1", pw: 1_700_000_000_000, exp: Date.now() + 60_000 };

  it("ritorna il payload firmato, dal cookie store e dalla richiesta", async () => {
    const token = signShareAccess(payload, SECRET);
    cookieStore.set(SHARE_ACCESS_COOKIE, token);

    await expect(readShareAccess()).resolves.toEqual(payload);
    expect(readShareAccessFromRequest(richiestaCon(token))).toEqual(payload);
  });

  it("senza cookie non c'è sblocco", async () => {
    await expect(readShareAccess()).resolves.toBeNull();
    expect(readShareAccessFromRequest(richiestaCon(undefined))).toBeNull();
  });

  it("un cookie firmato con un altro secret non vale", async () => {
    const token = signShareAccess(payload, "un-altro-secret");
    cookieStore.set(SHARE_ACCESS_COOKIE, token);

    await expect(readShareAccess()).resolves.toBeNull();
    expect(readShareAccessFromRequest(richiestaCon(token))).toBeNull();
  });

  it("un payload manomesso non vale (la firma non torna)", async () => {
    const [prefix, , sig] = signShareAccess(payload, SECRET).split(".");
    const altroShareId = Buffer.from(
      JSON.stringify({ ...payload, shareId: "share-2" }),
    ).toString("base64url");
    const token = `${prefix}.${altroShareId}.${sig}`;
    cookieStore.set(SHARE_ACCESS_COOKIE, token);

    await expect(readShareAccess()).resolves.toBeNull();
    expect(readShareAccessFromRequest(richiestaCon(token))).toBeNull();
  });

  it("uno sblocco scaduto non vale più", async () => {
    const token = signShareAccess({ ...payload, exp: Date.now() - 1 }, SECRET);
    cookieStore.set(SHARE_ACCESS_COOKIE, token);

    await expect(readShareAccess()).resolves.toBeNull();
    expect(readShareAccessFromRequest(richiestaCon(token))).toBeNull();
  });
});
