import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";

/** Interruttore dell'importazione (C3, 10b) sul database vero, passando dall'azione con `requirePlatformAdmin` simulato. */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));
const current = vi.hoisted(() => ({ admin: null as { id: string; email: string; name: string } | null }));
vi.mock("@/lib/platform/as-platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform/as-platform")>()),
  requirePlatformAdmin: vi.fn(async () => {
    if (!current.admin) throw new Error("NEXT_NOT_FOUND");
    return current.admin;
  }),
}));

import { findPlatformSettings } from "@/modules/subscriptions/subscription.repository";
import { saveDeletionSettingsAction } from "./platform.actions";

const admin = { id: `zinteg-${randomUUID()}`, email: "zinteg-import@test.local", name: "Admin" };
let saved = false;

const row = () => platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
const form = (enabled: boolean, reason: string) => {
  const f = new FormData();
  f.set("switch", "importEnabled");
  f.set("enabled", String(enabled));
  f.set("reason", reason);
  return f;
};
const audit = (reason: string) => platformDb.platformAuditLog.findMany({ where: { actorUserId: admin.id, reason } });

beforeAll(async () => {
  saved = (await row()).importEnabled;
});

afterAll(async () => {
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: { importEnabled: saved } });
  await platformDb.platformAuditLog.deleteMany({ where: { actorUserId: admin.id } }).catch(() => undefined);
  await disconnectDb();
}, 60_000);

describe("interruttore importEnabled", () => {
  it("l'amministratore accende e spegne; il servizio legge il valore fresco; il registro ha solo il vecchio e il nuovo booleano", async () => {
    current.admin = admin;
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { importEnabled: false } });
    const on = `Prova accensione importazione ${randomUUID()}`;
    expect(await saveDeletionSettingsAction({}, form(true, on))).toMatchObject({ ok: true });
    expect((await findPlatformSettings())?.importEnabled).toBe(true);
    const rows = await audit(on);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "platform_settings.changed", entityType: "PlatformSettings" });
    expect(JSON.stringify(rows[0]!.before)).toContain('"importEnabled":false');
    expect(JSON.stringify(rows[0]!.after)).toContain('"importEnabled":true');
    expect(JSON.stringify(rows[0]!.after)).not.toContain("@");

    const off = `Prova spegnimento importazione ${randomUUID()}`;
    expect(await saveDeletionSettingsAction({}, form(false, off))).toMatchObject({ ok: true });
    expect((await findPlatformSettings())?.importEnabled).toBe(false);
    expect(await audit(off)).toHaveLength(1);
  });

  it("senza amministratore l'azione e' rifiutata e non cambia niente", async () => {
    current.admin = null;
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { importEnabled: false } });
    const reason = `Prova rifiuto importazione ${randomUUID()}`;
    await expect(saveDeletionSettingsAction({}, form(true, reason))).rejects.toThrow("NEXT_NOT_FOUND");
    expect((await row()).importEnabled).toBe(false);
    expect(await audit(reason)).toHaveLength(0);
  });
});
