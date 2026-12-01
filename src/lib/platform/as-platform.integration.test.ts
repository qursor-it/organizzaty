import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { generateApiToken, TOKEN_KIND_MCP } from "@/lib/auth/api-token";
import { platformDb } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { isPlatformAdmin } from "./platform-admin";
import { requirePlatformAdmin } from "./as-platform";

/**
 * Il cancello del pannello sul database vero: le condizioni si rileggono a ogni chiamata. La
 * sessione e' simulata con `auth()` (i claim `mfa` e `loginAt` li scrive il login in due passi).
 */

const tag = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const userIds: string[] = [];

async function utente(opts: { admin?: boolean; totp?: "confirmed" | "pending" | "none"; confirmedAt?: Date } = {}) {
  const user = await platformDb.user.create({
    data: {
      email: `plat-${tag}-${userIds.length}@test.local`,
      name: "Admin prova",
      isActive: true,
      memberships: { create: { role: Role.member, organizationId: DEFAULT_ORGANIZATION_ID } },
    },
  });
  userIds.push(user.id);
  if (opts.admin !== false) await platformDb.platformAdmin.create({ data: { userId: user.id, grantedBy: "test" } });
  const totp = opts.totp ?? "confirmed";
  if (totp !== "none") {
    await platformDb.userTotp.create({
      data: {
        userId: user.id,
        secretEncrypted: "x",
        confirmedAt: totp === "confirmed" ? (opts.confirmedAt ?? new Date(Date.now() - 2 * HOUR)) : null,
      },
    });
  }
  return user;
}

function login(userId: string, over: Record<string, unknown> = {}) {
  auth.mockResolvedValue({ user: { id: userId, mfa: true, issuedAt: Date.now() - HOUR, ...over } });
}

beforeEach(() => auth.mockReset());

afterAll(async () => {
  await platformDb.platformAuditLog.deleteMany({ where: { entityId: { in: userIds } } }).catch(() => undefined);
  await platformDb.apiToken.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("requirePlatformAdmin sul database", () => {
  it("ammette un amministratore con TOTP verificato", async () => {
    const u = await utente();
    login(u.id);
    await expect(requirePlatformAdmin()).resolves.toMatchObject({ id: u.id, email: u.email });
    await expect(isPlatformAdmin(u.id)).resolves.toBe(true);
  });

  it("404 per un utente normale, anche con mfa nel JWT", async () => {
    const u = await utente({ admin: false });
    login(u.id);
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(isPlatformAdmin(u.id)).resolves.toBe(false);
  });

  it("404 senza mfa nel JWT", async () => {
    const u = await utente();
    login(u.id, { mfa: undefined });
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404 con TOTP non confermato o assente", async () => {
    for (const totp of ["pending", "none"] as const) {
      const u = await utente({ totp });
      login(u.id);
      await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
    }
  });

  it("404 con sessione piu' vecchia di 12 ore", async () => {
    const u = await utente({ confirmedAt: new Date(Date.now() - 20 * HOUR) });
    login(u.id, { issuedAt: Date.now() - 13 * HOUR });
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404 se il TOTP e' stato rifatto dopo il login", async () => {
    const u = await utente({ confirmedAt: new Date() });
    login(u.id, { issuedAt: Date.now() - HOUR });
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404 se l'utente e' disattivato o la password e' cambiata dopo il login", async () => {
    const u = await utente();
    login(u.id);
    await platformDb.user.update({ where: { id: u.id }, data: { isActive: false } });
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
    await platformDb.user.update({ where: { id: u.id }, data: { isActive: true, passwordChangedAt: new Date() } });
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404 con un Bearer o un token MCP valido di un amministratore: non c'e' sessione NextAuth", async () => {
    const u = await utente();
    for (const kind of ["api", TOKEN_KIND_MCP] as const) {
      const { tokenHash } = generateApiToken(kind);
      await platformDb.apiToken.create({
        data: {
          userId: u.id,
          organizationId: DEFAULT_ORGANIZATION_ID,
          name: `token ${kind}`,
          tokenHash,
          kind,
          expiresAt: kind === TOKEN_KIND_MCP ? new Date(Date.now() + HOUR) : null,
        },
      });
    }
    auth.mockResolvedValue(null);
    await expect(requirePlatformAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("scripts/platform-admin.mjs", () => {
  function run(cmd: string, email: string) {
    return spawnSync(process.execPath, [join(process.cwd(), "scripts", "platform-admin.mjs"), cmd, email], {
      env: { ...process.env, HUB_PLATFORM_ADMIN_CONFIRM: "true" },
      encoding: "utf8",
    });
  }

  it("grant, revoke e reset-totp sono idempotenti e scrivono il registro", async () => {
    const u = await utente({ admin: false });
    const upper = u.email.toUpperCase();

    expect(run("grant", upper).status).toBe(0);
    expect(run("grant", u.email).status).toBe(0);
    expect(await platformDb.platformAdmin.count({ where: { userId: u.id } })).toBe(1);
    expect(await platformDb.platformAuditLog.count({ where: { entityId: u.id, action: "platform_admin.granted" } })).toBe(1);

    const reset = run("reset-totp", u.email);
    expect(reset.status).toBe(0);
    expect(await platformDb.userTotp.count({ where: { userId: u.id } })).toBe(0);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).not.toBeNull();
    expect(run("reset-totp", u.email).status).toBe(0);
    expect(await platformDb.platformAuditLog.count({ where: { entityId: u.id, action: "totp.reset" } })).toBe(2);

    expect(run("revoke", u.email).status).toBe(0);
    expect(run("revoke", u.email).status).toBe(0);
    expect(await platformDb.platformAdmin.count({ where: { userId: u.id } })).toBe(0);
    expect(await platformDb.platformAuditLog.count({ where: { entityId: u.id, action: "platform_admin.revoked" } })).toBe(1);
  });

  it("rifiuta senza conferma esplicita e con un'email sconosciuta", () => {
    const noConfirm = spawnSync(process.execPath, [join(process.cwd(), "scripts", "platform-admin.mjs"), "grant", "x@y.it"], {
      env: { ...process.env, HUB_PLATFORM_ADMIN_CONFIRM: "" },
      encoding: "utf8",
    });
    expect(noConfirm.status).toBe(1);
    expect(run("grant", `nessuno-${tag}@test.local`).status).toBe(1);
  });
});
