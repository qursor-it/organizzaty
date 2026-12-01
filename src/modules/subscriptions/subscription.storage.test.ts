import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sumTotalBytes: vi.fn(),
  getEntitlements: vi.fn(),
}));

vi.mock("@/modules/attachments/attachment.repository", () => ({ sumTotalBytes: mocks.sumTotalBytes }));
vi.mock("./subscription.entitlements", () => ({ getEntitlements: mocks.getEntitlements }));
vi.mock("@/lib/organization-context", () => ({
  withOrganization: async (_id: string, fn: () => Promise<unknown>) => fn(),
}));

import { StorageLimitError } from "@/lib/errors";
import {
  assertStorageAvailable,
  getStorageUsedBytes,
  invalidateStorageUsed,
  STORAGE_USED_TTL_MS,
} from "./subscription.storage";

const GB = 1024 ** 3;
const limit = (storageBytes: number | null) =>
  mocks.getEntitlements.mockResolvedValue({ limits: { storageBytes } });

beforeEach(() => {
  vi.clearAllMocks();
  invalidateStorageUsed("org-1");
  invalidateStorageUsed("org-2");
});

describe("assertStorageAvailable", () => {
  it("senza limite non legge nemmeno la somma", async () => {
    limit(null);
    await expect(assertStorageAvailable("org-1", 999 * GB)).resolves.toBeUndefined();
    expect(mocks.sumTotalBytes).not.toHaveBeenCalled();
  });

  it("usato piu' in arrivo uguale al limite passa, un byte in piu' no", async () => {
    limit(100);
    mocks.sumTotalBytes.mockResolvedValue(60);
    await expect(assertStorageAvailable("org-1", 40)).resolves.toBeUndefined();
    await expect(assertStorageAvailable("org-1", 41)).rejects.toBeInstanceOf(StorageLimitError);
  });

  it("l'errore e' 413 con codice STORAGE_LIMIT_EXCEEDED e dice usato e limite leggibili", async () => {
    limit(10 * GB);
    mocks.sumTotalBytes.mockResolvedValue(Math.round(9.9 * GB));
    const error = await assertStorageAvailable("org-1", GB).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageLimitError);
    const e = error as StorageLimitError;
    expect(e.httpStatus).toBe(413);
    expect(e.code).toBe("STORAGE_LIMIT_EXCEEDED");
    expect(e.message).toContain("Hai usato 9,9 GB di 10 GB");
    expect(e.details).toMatchObject({ limitBytes: 10 * GB });
  });

  it("per chi carica da un link pubblico il messaggio non rivela i numeri", async () => {
    limit(100);
    mocks.sumTotalBytes.mockResolvedValue(100);
    const e = (await assertStorageAvailable("org-1", 1, "external").catch((x: unknown) => x)) as StorageLimitError;
    expect(e.message).toBe("Lo spazio dell'azienda è esaurito, avvisa chi ti ha inviato il link.");
    expect(e.details).toEqual({});
  });
});

describe("getStorageUsedBytes", () => {
  it("due letture entro 30 secondi leggono il database una volta", async () => {
    mocks.sumTotalBytes.mockResolvedValue(5);
    const t = 1_000_000;
    expect(await getStorageUsedBytes("org-1", t)).toBe(5);
    expect(await getStorageUsedBytes("org-1", t + STORAGE_USED_TTL_MS - 1)).toBe(5);
    expect(mocks.sumTotalBytes).toHaveBeenCalledTimes(1);
    await getStorageUsedBytes("org-1", t + STORAGE_USED_TTL_MS);
    expect(mocks.sumTotalBytes).toHaveBeenCalledTimes(2);
  });

  it("invalidateStorageUsed forza la rilettura, e solo per quell'azienda", async () => {
    mocks.sumTotalBytes.mockResolvedValue(5);
    await getStorageUsedBytes("org-1");
    await getStorageUsedBytes("org-2");
    invalidateStorageUsed("org-1");
    await getStorageUsedBytes("org-1");
    await getStorageUsedBytes("org-2");
    expect(mocks.sumTotalBytes).toHaveBeenCalledTimes(3);
  });
});
