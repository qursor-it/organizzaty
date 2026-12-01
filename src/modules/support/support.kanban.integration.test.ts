import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskStatus } from "@/generated/prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { requestOrganizationId } from "@/lib/auth/request-organization";
import { disconnectDb, platformDb } from "@/lib/db";
import { loadKanbanPane, loadKanbanShell } from "@/app/dashboard/kanban/board-page-data";
import { seedSupportWorld, type SupportWorld } from "@/tests/integration/support-world";

const { jar, auth } = vi.hoisted(() => ({ jar: new Map<string, string>(), auth: vi.fn() }));
vi.mock("next/headers", async () => {
  const { makeCookieStore } = await import("@/tests/integration/support-world");
  return { headers: vi.fn(async () => new Headers()), cookies: vi.fn(async () => makeCookieStore(jar)) };
});
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import { SUPPORT_COOKIE } from "./support.constants";
import { clearSupportCache } from "./support.session";
import { clearEndedSessions } from "./support.session.service";

/**
 * La kanban in sessione di supporto: le letture della board non devono scrivere. Prima i "sweep"
 * pigri (archiviazione automatica dei completati, promemoria dei task fermi) giravano a ogni
 * lettura, la scrittura finiva nella guardia della sola lettura e il caricamento del pannello,
 * che inghiotte gli errori, mostrava una board vuota.
 */

let world: SupportWorld;
let workspaceId = "";
let columnId = "";
const TAG = randomUUID().slice(0, 6);
const OLD = new Date(Date.now() - 90 * 86_400_000);

beforeAll(async () => {
  world = await seedSupportWorld();
  const org = world.clientOrgId;
  // Archiviazione automatica a 30 giorni (default) e promemoria dei task fermi attivi.
  await platformDb.organizationSettings.upsert({
    where: { organizationId: org },
    update: { taskAutoArchiveDays: 30, taskStaleReminderDays: 7 },
    create: { organizationId: org, taskAutoArchiveDays: 30, taskStaleReminderDays: 7 },
  });
  workspaceId = (
    await platformDb.kanbanWorkspace.create({ data: { organizationId: org, name: `Board ${TAG}`, createdById: world.ownerId } })
  ).id;
  columnId = (
    await platformDb.kanbanColumn.create({ data: { organizationId: org, workspaceId, name: "In corso", status: TaskStatus.in_progress } })
  ).id;
  await platformDb.task.create({
    data: { organizationId: org, workspaceId, columnId, title: `Task board ${TAG}`, code: `KAN-${TAG}`, statusChangedAt: OLD },
  });
  // Un completato vecchio: l'archiviazione automatica lo toccherebbe.
  await platformDb.task.create({
    data: { organizationId: org, workspaceId, columnId, title: `Fatto ${TAG}`, code: `KAF-${TAG}`, status: TaskStatus.done, statusChangedAt: OLD },
  });
  auth.mockResolvedValue(world.session());
  await requestOrganizationId();
}, 60_000);

afterAll(async () => {
  await platformDb.task.deleteMany({ where: { organizationId: { in: world.orgIds } } });
  await platformDb.kanbanColumn.deleteMany({ where: { organizationId: { in: world.orgIds } } });
  await platformDb.kanbanWorkspace.deleteMany({ where: { organizationId: { in: world.orgIds } } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: world.orgIds } } });
  await world.cleanup();
  await disconnectDb();
});

beforeEach(() => {
  jar.clear();
  clearSupportCache();
  clearEndedSessions();
  auth.mockResolvedValue(world.session());
  jar.set("authjs.session-token", "sessione-prova");
  jar.set(SUPPORT_COOKIE, world.cookie());
});

describe("kanban in sessione di supporto", () => {
  it("la barra dei workspace sceglie il workspace e il pannello della board mostra i task", async () => {
    const actor = (await getCurrentUser())!;
    expect(actor.via).toBe("support");
    const shell = await loadKanbanShell(actor, {}, { personal: false });
    expect(shell.selectedId).toBe(workspaceId);
    const errori = vi.spyOn(console, "error").mockImplementation(() => {});
    const pane = await loadKanbanPane(actor, { view: "board", workspaceId, personal: false });
    expect(errori).not.toHaveBeenCalled();
    errori.mockRestore();
    expect(pane.columns.map((c) => c.name)).toEqual(["In corso"]);
    expect(pane.tasks.map((t) => t.title)).toContain(`Task board ${TAG}`);
  });

  it("l'archivio si apre e non archivia nulla", async () => {
    const actor = (await getCurrentUser())!;
    const errori = vi.spyOn(console, "error").mockImplementation(() => {});
    await loadKanbanPane(actor, { view: "archive", workspaceId, personal: false });
    expect(errori).not.toHaveBeenCalled();
    errori.mockRestore();
    const fatto = await platformDb.task.findFirst({ where: { organizationId: world.clientOrgId, code: `KAF-${TAG}` } });
    expect(fatto?.archivedAt).toBeNull();
  });
});
