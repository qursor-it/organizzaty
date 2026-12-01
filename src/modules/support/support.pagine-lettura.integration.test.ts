import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { requestOrganizationId } from "@/lib/auth/request-organization";
import { disconnectDb, platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { listAttachments } from "@/modules/attachments/attachment.service";
import { getEvent, listEvents } from "@/modules/calendar/calendar.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { createComment, listComments } from "@/modules/comments/comment.service";
import {
  createNote,
  getNote,
  getNoteCountsByClient,
  getNoteCountsByFolder,
  listDeletedNotes,
  listFolderNotes,
  listNoteTaskIds,
  listNotes,
} from "@/modules/notes/note.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { getTask, listSubtasks, listTimeEntries } from "@/modules/tasks/task.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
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
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import { SUPPORT_COOKIE } from "./support.constants";
import { clearSupportCache } from "./support.session";
import { clearEndedSessions } from "./support.session.service";

/**
 * Le pagine di dettaglio con la sola lettura: i loader del task (e le letture di note, commenti e
 * calendario) non devono lanciare con `read`, e la privacy delle note resta quella di sempre.
 */

let world: SupportWorld;
let taskId = "";
let eventId = "";
let privateNoteId = "";
let readOnlyMember: AuthUser;
const TAG = randomUUID().slice(0, 6);

beforeAll(async () => {
  world = await seedSupportWorld();
  const org = world.clientOrgId;
  taskId = (await platformDb.task.create({ data: { organizationId: org, title: `Task lettura ${TAG}`, code: `LET-${TAG}` } })).id;
  await platformDb.comment.create({
    data: { organizationId: org, entityType: "task", entityId: taskId, authorId: world.ownerId, body: "Commento visibile" },
  });
  const publicNote = await platformDb.note.create({
    data: { organizationId: org, authorId: world.ownerId, title: "Nota pubblica", content: "per tutti", isPublic: true },
  });
  const privateNote = await platformDb.note.create({
    data: { organizationId: org, authorId: world.ownerId, title: "Nota privata", content: "segreto", isPublic: false },
  });
  privateNoteId = privateNote.id;
  for (const note of [publicNote, privateNote]) {
    await platformDb.noteTask.create({ data: { organizationId: org, noteId: note.id, taskId } });
  }
  eventId = (
    await platformDb.calendarEvent.create({
      data: { organizationId: org, title: "Evento visibile", startAt: new Date(), endAt: new Date(Date.now() + 3_600_000) },
    })
  ).id;
  const memberId = `u-zinteg-lettura-${randomUUID()}`;
  await platformDb.user.create({
    data: { id: memberId, name: "Membro Lettura", email: `${memberId}@test.local`, isActive: true, memberships: { create: { organizationId: org, role: Role.member } } },
  });
  world.userIds.push(memberId);
  readOnlyMember = {
    id: memberId,
    role: Role.member,
    isActive: true,
    moduleAccess: { tasks: "read", notes: "read", comments: "read", calendar: "read", clients: "read", projects: "read", workspaces: "read", attachments: "read" },
  };
  auth.mockResolvedValue(world.session());
  await requestOrganizationId();
}, 60_000);

afterAll(async () => {
  for (const table of ["noteTask", "note", "comment", "calendarEvent", "task"] as const) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (platformDb as any)[table].deleteMany({ where: { organizationId: { in: world.orgIds } } });
  }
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

/** Gli stessi loader di `src/app/dashboard/task/[id]/page.tsx`, nello stesso ordine. */
async function loadTaskPage(actor: AuthUser) {
  const task = await getTask(actor, taskId);
  const [comments, entries, workspaces, clients, projects, subtasks, notes, attachments] = await Promise.all([
    listComments(actor, { entityType: "task", entityId: task.id }),
    listTimeEntries(actor, task.id),
    listWorkspaces(actor, task.ownerId !== null),
    listClientOptions(actor),
    listProjectOptions(actor),
    listSubtasks(actor, task.id),
    listNotes(actor, { taskId: task.id, pageSize: 100 }),
    listAttachments(actor, "task", task.id),
  ]);
  return { task, comments, entries, workspaces, clients, projects, subtasks, notes, attachments };
}

describe("sessione di supporto (tutto a read)", () => {
  it("i loader della pagina del task non lanciano e mostrano commenti e note visibili", async () => {
    const actor = (await getCurrentUser())!;
    expect(actor.via).toBe("support");
    const page = await loadTaskPage(actor);
    expect(page.task.id).toBe(taskId);
    expect(page.comments.map((c) => c.body)).toEqual(["Commento visibile"]);
    expect(page.notes.items.map((n) => n.title)).toEqual(["Nota pubblica"]);
  });

  it("la nota privata altrui resta invisibile: elenco, conteggi e lettura per id", async () => {
    const actor = (await getCurrentUser())!;
    const all = await listNotes(actor, { pageSize: 100 });
    expect(all.items.map((n) => n.title)).not.toContain("Nota privata");
    const folder = await listFolderNotes(actor, null, {});
    expect(folder.map((n) => n.title)).not.toContain("Nota privata");
    const counts = await getNoteCountsByFolder(actor);
    expect(counts[""]).toBe(1);
    await getNoteCountsByClient(actor);
    await expect(listDeletedNotes(actor, { pageSize: 1 })).resolves.toMatchObject({ total: 0 });
    await expect(getNote(actor, privateNoteId)).rejects.toThrow("Nota non trovata");
    await expect(listNoteTaskIds(actor, privateNoteId)).rejects.toThrow("Nota non trovata");
  });

  it("il calendario si legge (elenco e dettaglio)", async () => {
    const actor = (await getCurrentUser())!;
    const range = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString(), pageSize: 100 };
    expect((await listEvents(actor, range)).items.map((e) => e.title)).toContain("Evento visibile");
    expect((await getEvent(actor, eventId)).title).toBe("Evento visibile");
  });

  it("scrivere resta vietato: nuovo commento e nuova nota", async () => {
    const actor = (await getCurrentUser())!;
    await expect(createComment(actor, { entityType: "task", entityId: taskId, body: "no" })).rejects.toThrow();
    await expect(createNote(actor, { title: "no", content: "no" })).rejects.toThrow();
  });
});

describe("membro a sola lettura su note, commenti e calendario", () => {
  it("i loader della pagina del task non lanciano e vede ciò che gli è visibile", async () => {
    const page = await withOrganization(world.clientOrgId, () => loadTaskPage(readOnlyMember));
    expect(page.comments.map((c) => c.body)).toEqual(["Commento visibile"]);
    expect(page.notes.items.map((n) => n.title)).toEqual(["Nota pubblica"]);
  });

  it("non vede la nota privata altrui e non può scrivere", async () => {
    await withOrganization(world.clientOrgId, async () => {
      await expect(getNote(readOnlyMember, privateNoteId)).rejects.toThrow("Nota non trovata");
      await expect(createComment(readOnlyMember, { entityType: "task", entityId: taskId, body: "no" })).rejects.toThrow();
      await expect(createNote(readOnlyMember, { title: "no", content: "no" })).rejects.toThrow();
      expect((await getEvent(readOnlyMember, eventId)).title).toBe("Evento visibile");
    });
  });

  it("senza nemmeno la lettura, note e commenti restano negati", async () => {
    const none: AuthUser = { ...readOnlyMember, moduleAccess: { notes: "none", comments: "none", calendar: "none" } };
    await withOrganization(world.clientOrgId, async () => {
      await expect(listNotes(none, {})).rejects.toThrow();
      await expect(listComments(none, { entityType: "task", entityId: taskId })).rejects.toThrow();
      await expect(listEvents(none, {})).rejects.toThrow();
    });
  });
});
