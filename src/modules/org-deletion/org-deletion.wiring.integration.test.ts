import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// recent-auth importa la sessione di NextAuth, che fuori da Next non si carica: la conferma qui e' iniettata.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("./org-deletion.notify", () => ({
  notifyDeletionRequested: vi.fn(async () => undefined),
  notifyDeletionCancelled: vi.fn(async () => undefined),
  notifyDeletionStarted: vi.fn(async () => undefined),
  notifyDeletionFinished: vi.fn(async () => undefined),
}));

import type { AuthUser } from "@/lib/access-control/core";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { LocalFileStorageProvider } from "@/lib/storage/local";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { runOrganizationDeletion } from "./org-deletion.engine";
import * as notify from "./org-deletion.notify";
import { cancelOrganizationDeletion, requestOrganizationDeletion } from "./org-deletion.service";

/** Cablaggio R3: senza agganci passati, servizio e motore chiamano le funzioni di org-deletion.notify. Azienda creata dal test. */
const tag = `zwir${Date.now().toString(36)}`;
const orgId = `${tag}-a`;
const userIds: string[] = [];
let root = "";
let originalRunEnabled = false;
let originalEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  originalRunEnabled = (await platformDb.platformSettings.findUnique({ where: { id: "platform" } }))?.deletionRunEnabled ?? false;
  await platformDb.platformSettings.upsert({ where: { id: "platform" }, create: { id: "platform", deletionRunEnabled: true }, update: { deletionRunEnabled: true } });
  originalEnv = { SMTP_HOST: process.env.SMTP_HOST, MAIL_FROM: process.env.MAIL_FROM, APP_URL: process.env.APP_URL };
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525", SMTP_SECURE: "false", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "noreply@qursor.it", APP_URL: "https://app.example.it" });
  root = await mkdtemp(path.join(tmpdir(), "org-wiring-"));
  await createTestOrganization({ data: { id: orgId, name: `Azienda ${orgId}` } });
  await platformDb.subscription.update({ where: { organizationId: orgId }, data: { status: "active" } });
});

afterAll(async () => {
  await platformDb.organizationDeletion.deleteMany({ where: { organizationId: orgId } });
  await platformDb.membership.deleteMany({ where: { organizationId: orgId } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: orgId } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await platformDb.pendingStorageOp.deleteMany({ where: { key: { contains: orgId } } });
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: { deletionRunEnabled: originalRunEnabled } });
  for (const [k, v] of Object.entries(originalEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await rm(root, { recursive: true, force: true });
});

describe("agganci di default delle email", () => {
  it("richiesta, annullo, Partenza e fine chiamano org-deletion.notify; la fine senza account macchina e col nome", async () => {
    const owner = await platformDb.user.create({ data: { name: "Owner", email: `${tag}-o@test.local` } });
    const machine = await platformDb.user.create({ data: { name: "Bot", email: `${tag}-bot@test.local`, isServiceAccount: true } });
    userIds.push(owner.id, machine.id);
    await platformDb.membership.create({ data: { organizationId: orgId, userId: owner.id, role: "owner" } });
    await platformDb.membership.create({ data: { organizationId: orgId, userId: machine.id } });
    const actor = { id: owner.id, role: "owner", isActive: true, via: "ui" } as AuthUser;
    const confirm = { confirm: vi.fn(async () => undefined) };
    const as = <T>(fn: () => Promise<T>) => withOrganization(orgId, fn);

    await as(() => requestOrganizationDeletion(actor, { confirmName: `Azienda ${orgId}` }, confirm));
    expect(notify.notifyDeletionRequested).toHaveBeenCalledWith(expect.objectContaining({ organizationId: orgId, origin: "owner" }));
    await as(() => cancelOrganizationDeletion(actor, confirm));
    expect(notify.notifyDeletionCancelled).toHaveBeenCalledWith({ organizationId: orgId, origin: "owner" });

    await as(() => requestOrganizationDeletion(actor, { confirmName: `Azienda ${orgId}` }, confirm));
    await platformDb.organizationDeletion.update({ where: { organizationId: orgId }, data: { scheduledFor: new Date(Date.now() - 3600_000) } });
    const result = await runOrganizationDeletion(orgId, { storage: new LocalFileStorageProvider(root) });
    expect(result.outcome).toBe("done");
    expect(notify.notifyDeletionStarted).toHaveBeenCalledWith({ organizationId: orgId });
    expect(notify.notifyDeletionFinished).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(notify.notifyDeletionFinished).mock.calls[0]![0];
    expect(arg.recipients.map((r) => r.email)).toEqual([owner.email]);
    expect(arg.organizationName).toBe(`Azienda ${orgId}`);
  });
});
