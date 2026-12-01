import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { platformDb } from "@/lib/db";

/**
 * Pagina Sicurezza dell'amministratore: l'azione di rigenerazione dei codici sul database vero,
 * con `requirePlatformAdmin` simulato, e il conteggio dei codici non usati.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
const current = vi.hoisted(() => ({ admin: null as { id: string; email: string } | null }));
vi.mock("@/lib/platform/as-platform", () => ({
  requirePlatformAdmin: vi.fn(async () => {
    if (!current.admin) throw new Error("NEXT_NOT_FOUND");
    return current.admin;
  }),
}));

import { regenerateRecoveryCodesAction } from "./platform.actions";
import { beginEnrollment, confirmEnrollment, verifySecondFactor } from "@/modules/totp/totp.service";
import { countUnusedRecoveryCodes } from "@/modules/totp/totp.repository";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function codeFor(secret: string, offset = 0): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30) + offset));
  const h = createHmac("sha1", b32decode(secret)).update(msg).digest();
  const off = h[h.length - 1]! & 0x0f;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

const userIds: string[] = [];
let secret = "";
let recovery: string[] = [];
let adminId = "";

const form = (code: string) => {
  const f = new FormData();
  f.set("code", code);
  return f;
};

beforeAll(async () => {
  adminId = `u-zinteg-sec-${randomUUID()}`;
  await platformDb.user.create({
    data: { id: adminId, name: "Admin Test", email: `${adminId}@test.local`, passwordHash: "x" },
  });
  userIds.push(adminId);
  const begin = await beginEnrollment(adminId, `${adminId}@test.local`);
  secret = begin.secret;
  recovery = (await confirmEnrollment(adminId, codeFor(secret, -1))).recoveryCodes;
  current.admin = { id: adminId, email: `${adminId}@test.local` };
}, 60_000);

afterAll(async () => {
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("rigenerazione dalla pagina Sicurezza", () => {
  it("il conteggio scende dopo l'uso di un codice di recupero", async () => {
    expect(await countUnusedRecoveryCodes(adminId)).toBe(10);
    expect(await verifySecondFactor(adminId, recovery[0]!, "recovery")).toEqual({ ok: true });
    expect(await countUnusedRecoveryCodes(adminId)).toBe(9);
  });

  it("con codice errato non cambia nulla e il messaggio e' generico", async () => {
    const right = [-1, 0, 1].map((o) => codeFor(secret, o));
    const bad = ["000000", "111111", "222222"].find((c) => !right.includes(c))!;
    expect(await regenerateRecoveryCodesAction({}, form(bad))).toEqual({ error: "Codice non valido o troppi tentativi" });
    expect(await countUnusedRecoveryCodes(adminId)).toBe(9);
    expect(await verifySecondFactor(adminId, recovery[1]!, "recovery")).toEqual({ ok: true });
  });

  it("con codice valido restituisce 10 codici e i vecchi non valgono piu'", async () => {
    const state = await regenerateRecoveryCodesAction({}, form(codeFor(secret, 0)));
    expect(state.error).toBeUndefined();
    expect(state.recoveryCodes).toHaveLength(10);
    expect(await countUnusedRecoveryCodes(adminId)).toBe(10);
    expect(await verifySecondFactor(adminId, recovery[2]!, "recovery")).toEqual({ ok: false, reason: "invalid" });
    expect(await verifySecondFactor(adminId, state.recoveryCodes![0]!, "recovery")).toEqual({ ok: true });
  });

  it("senza amministratore risponde 404 e non tocca nulla", async () => {
    const saved = current.admin;
    current.admin = null;
    await expect(regenerateRecoveryCodesAction({}, form(codeFor(secret, 1)))).rejects.toThrow("NEXT_NOT_FOUND");
    current.admin = saved;
    expect(await countUnusedRecoveryCodes(adminId)).toBe(9);
  });
});
