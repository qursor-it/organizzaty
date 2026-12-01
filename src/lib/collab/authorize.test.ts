import { describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { canAccessItem, type AuthUser } from "@/lib/permissions";
import { canEditNote, canViewNote } from "@/modules/notes/note.permissions";
import { toOwnableTask } from "@/modules/tasks/task.permissions";
import { canEditCollabField, canViewCollabField } from "./authorize";
import { COLLAB_FIELD_REGISTRY } from "./registry";

const notesField = COLLAB_FIELD_REGISTRY.find((f) => f.entity === "note" && !f.field);
if (!notesField) throw new Error("campo collaborativo 'note' non trovato nel registro");

const taskField = COLLAB_FIELD_REGISTRY.find(
  (f) => f.entity === "task" && f.field === "description",
);
if (!taskField) throw new Error("campo collaborativo 'task:description' non trovato nel registro");

const projectField = COLLAB_FIELD_REGISTRY.find(
  (f) => f.entity === "project" && f.field === "description",
);
if (!projectField) {
  throw new Error("campo collaborativo 'project:description' non trovato nel registro");
}

const AUTHOR_ID = "author-1";

/**
 * Parity test: canEditCollabField / canViewCollabField per il campo "note"
 * (itemPolicy "noteVisibility") devono dare esattamente lo stesso verdetto di
 * canEditNote / canViewNote (src/modules/notes/note.permissions.ts), altrimenti
 * un utente potrebbe aprire/modificare via editing realtime un contenuto che la
 * mutation REST/Server Action gli negherebbe (o viceversa). Copre la "privacy
 * vera": nessun bypass owner/admin/manage su una nota privata.
 */
describe("parità collab ↔ permessi nota (itemPolicy noteVisibility)", () => {
  const author: AuthUser = { id: AUTHOR_ID, role: Role.member, isActive: true };
  const stranger: AuthUser = {
    id: "stranger-1",
    role: Role.member,
    isActive: true,
    moduleAccess: { notes: "write" },
  };
  const manager: AuthUser = {
    id: "manager-1",
    role: Role.member,
    isActive: true,
    moduleAccess: { notes: "manage" },
  };

  const cases: {
    label: string;
    user: AuthUser;
    isPublic: boolean;
    allowedViewerIds: string[];
  }[] = [
    { label: "autore su nota privata", user: author, isPublic: false, allowedViewerIds: [] },
    { label: "estraneo su nota privata (nascosta)", user: stranger, isPublic: false, allowedViewerIds: [] },
    { label: "manage su nota pubblica altrui", user: manager, isPublic: true, allowedViewerIds: [] },
  ];

  for (const { label, user, isPublic, allowedViewerIds } of cases) {
    it(`${label}: stesso verdetto view+edit`, () => {
      const note = { authorId: AUTHOR_ID, isPublic, allowedViewerIds };
      const parent = { ownerId: AUTHOR_ID, isPublic, allowedViewerIds };

      expect(canViewCollabField(user, notesField, parent)).toBe(canViewNote(user, note));
      expect(canEditCollabField(user, notesField, parent)).toBe(canEditNote(user, note));
    });
  }
});

/**
 * Parity test: canEditCollabField per il campo "task:description" deve dare
 * esattamente lo stesso verdetto di canAccessItem(actor, "tasks",
 * toOwnableTask(task), "write") — la regola effettivamente applicata da
 * task.service.ts::updateTask (requirePermission(canManageTasks) +
 * assertCanAccessTask, che insieme equivalgono a canAccessItem con
 * minLevel "write", vedi authorize.ts). Copre in particolare il bug fissato
 * in questa fase: un task PUBBLICO (ownerId null) deve restare modificabile
 * da un utente con solo "write" anche se non è owner/assignee — la vecchia
 * regola "manage-or-owner" lo avrebbe erroneamente declassato a sola lettura.
 */
describe("canEditCollabField parity con canAccessItem (campo task:description)", () => {
  const OWNER_ID = "task-owner-1";

  const writeNonOwner: AuthUser = {
    id: "write-non-owner-1",
    role: Role.member,
    isActive: true,
    moduleAccess: { tasks: "write" },
  };
  const manageUser: AuthUser = {
    id: "manage-user-1",
    role: Role.member,
    isActive: true,
    moduleAccess: { tasks: "manage" },
  };

  const cases: {
    label: string;
    user: AuthUser;
    ownerId: string | null;
    assignedToId: string | null;
    expected: boolean;
  }[] = [
    {
      label: "task pubblico + write non-owner (bug fissato: deve poter modificare)",
      user: writeNonOwner,
      ownerId: null,
      assignedToId: null,
      expected: true,
    },
    {
      label: "task privato + utente con manage sul modulo",
      user: manageUser,
      ownerId: OWNER_ID,
      assignedToId: null,
      expected: true,
    },
  ];

  for (const { label, user, ownerId, assignedToId, expected } of cases) {
    it(`${label}: stesso verdetto (${expected})`, () => {
      const viaModule = canAccessItem(
        user,
        "tasks",
        toOwnableTask({ ownerId, assignedToId }),
        "write",
      );
      const viaCollab = canEditCollabField(user, taskField, { ownerId, assignedToId });
      expect(viaModule).toBe(expected);
      expect(viaCollab).toBe(expected);
      expect(viaCollab).toBe(viaModule);
    });
  }
});

describe("canViewCollabField", () => {
  it("policy moduleOnly (project): read sul modulo basta, parent ignorato", () => {
    const readOnlyMember: AuthUser = {
      id: "reader-proj-1",
      role: Role.member,
      isActive: true,
      moduleAccess: { projects: "read" },
    };
    expect(canViewCollabField(readOnlyMember, projectField, null)).toBe(true);
    expect(
      canViewCollabField(readOnlyMember, projectField, { ownerId: "someone-else" }),
    ).toBe(true);

    const noAccessMember: AuthUser = {
      id: "reader-proj-2",
      role: Role.member,
      isActive: true,
      moduleAccess: { projects: "none" },
    };
    expect(canViewCollabField(noAccessMember, projectField, null)).toBe(false);
  });

  /**
   * Privacy-leak fix: per la policy "privacy" la view deve rispecchiare
   * canAccessItem(actor, "tasks", toOwnableTask(task), "read"), altrimenti un
   * utente con solo "tasks:read" potrebbe aprire una stanza websocket in sola
   * lettura e leggere la descrizione di un task privato altrui (che l'app
   * nasconderebbe con NotFoundError via canAccessTask).
   */
  describe("policy privacy (task): parity con canAccessItem(..., 'read')", () => {
    const OWNER_ID = "task-owner-1";
    const ASSIGNEE_ID = "task-assignee-1";

    const readNonOwner: AuthUser = {
      id: "read-non-owner-1",
      role: Role.member,
      isActive: true,
      moduleAccess: { tasks: "read" },
    };
    const ownerAsActor: AuthUser = {
      id: OWNER_ID,
      role: Role.member,
      isActive: true,
      moduleAccess: { tasks: "read" },
    };
    const assigneeAsActor: AuthUser = {
      id: ASSIGNEE_ID,
      role: Role.member,
      isActive: true,
      moduleAccess: { tasks: "read" },
    };

    const cases: {
      label: string;
      user: AuthUser;
      ownerId: string | null;
      assignedToId: string | null;
      expected: boolean;
    }[] = [
      {
        label: "task privato + read non-owner/non-assignee (leak fissato)",
        user: readNonOwner,
        ownerId: OWNER_ID,
        assignedToId: null,
        expected: false,
      },
      {
        label: "task pubblico + read",
        user: readNonOwner,
        ownerId: null,
        assignedToId: null,
        expected: true,
      },
      {
        label: "task privato + owner",
        user: ownerAsActor,
        ownerId: OWNER_ID,
        assignedToId: null,
        expected: true,
      },
      {
        label: "task privato + assignee",
        user: assigneeAsActor,
        ownerId: OWNER_ID,
        assignedToId: ASSIGNEE_ID,
        expected: true,
      },
    ];

    for (const { label, user, ownerId, assignedToId, expected } of cases) {
      it(`${label}: stesso verdetto (${expected})`, () => {
        const viaModule = canAccessItem(
          user,
          "tasks",
          toOwnableTask({ ownerId, assignedToId }),
          "read",
        );
        const viaCollab = canViewCollabField(user, taskField, { ownerId, assignedToId });
        expect(viaModule).toBe(expected);
        expect(viaCollab).toBe(expected);
        expect(viaCollab).toBe(viaModule);
      });
    }
  });
});
