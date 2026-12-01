import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import {
  canCreateNotes,
  canEditNote,
  canReadNotes,
  canSetNoteVisibility,
  canViewNote,
  type NoteVisibility,
} from "./note.permissions";

/**
 * "Privacy vera": su una nota privata NON esiste bypass owner/admin/manage.
 * Sono le regole che il layer collaborativo replica (vedi lib/collab/authorize),
 * quindi ogni deroga qui si propagherebbe anche all'editing realtime.
 */
const AUTORE = "a1";
const INVITATO = "v1";

const autore: AuthUser = { id: AUTORE, role: Role.member, isActive: true };
const invitato: AuthUser = { id: INVITATO, role: Role.member, isActive: true };
const estraneo: AuthUser = { id: "x1", role: Role.member, isActive: true };
const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

function nota(over: Partial<NoteVisibility> = {}): NoteVisibility {
  return { authorId: AUTORE, isPublic: false, allowedViewerIds: [], ...over };
}

describe("canReadNotes", () => {
  it.each([
    ["accesso 'read' al modulo", { notes: "read" as const }, true],
    ["accesso 'none' al modulo", { notes: "none" as const }, false],
  ])("%s → %s", (_label, moduleAccess, expected) => {
    expect(canReadNotes({ ...estraneo, moduleAccess })).toBe(expected);
  });
});

describe("canCreateNotes", () => {
  it("il default member ('write') consente di creare", () => {
    expect(canCreateNotes(estraneo)).toBe(true);
  });

  it("un member declassato a 'read' non crea più", () => {
    expect(canCreateNotes({ ...estraneo, moduleAccess: { notes: "read" } })).toBe(false);
  });

  it("utente disattivato non crea", () => {
    expect(canCreateNotes({ ...owner, isActive: false })).toBe(false);
  });
});

describe("canViewNote", () => {
  it("nota pubblica: visibile a chiunque, anche a un estraneo", () => {
    expect(canViewNote(estraneo, nota({ isPublic: true }))).toBe(true);
  });

  it("nota privata: l'autore la vede", () => {
    expect(canViewNote(autore, nota())).toBe(true);
  });

  it("nota privata condivisa: l'invitato la vede", () => {
    expect(canViewNote(invitato, nota({ allowedViewerIds: [INVITATO] }))).toBe(true);
  });

  it("nota privata: un estraneo NON la vede", () => {
    expect(canViewNote(estraneo, nota({ allowedViewerIds: [INVITATO] }))).toBe(false);
  });

  it("privacy vera: nemmeno owner vede una nota privata altrui", () => {
    expect(canViewNote(owner, nota())).toBe(false);
  });

  it("privacy vera: nemmeno 'manage' esplicito sul modulo apre una nota privata", () => {
    const manager: AuthUser = { ...estraneo, moduleAccess: { notes: "manage" } };
    expect(canViewNote(manager, nota())).toBe(false);
  });
});

describe("canEditNote", () => {
  it("l'autore modifica sempre, anche se la nota è privata", () => {
    expect(canEditNote(autore, nota())).toBe(true);
  });

  it("l'invitato ha accesso in scrittura (condivisione = co-editing)", () => {
    expect(canEditNote(invitato, nota({ allowedViewerIds: [INVITATO] }))).toBe(true);
  });

  it("su nota PUBBLICA chi ha 'manage' può modificare", () => {
    const manager: AuthUser = { ...estraneo, moduleAccess: { notes: "manage" } };
    expect(canEditNote(manager, nota({ isPublic: true }))).toBe(true);
  });

  it("su nota pubblica il solo 'write' NON basta per modificare l'altrui", () => {
    const scrittore: AuthUser = { ...estraneo, moduleAccess: { notes: "write" } };
    expect(canEditNote(scrittore, nota({ isPublic: true }))).toBe(false);
  });

  it("privacy vera: 'manage' non entra su una nota PRIVATA altrui", () => {
    const manager: AuthUser = { ...estraneo, moduleAccess: { notes: "manage" } };
    expect(canEditNote(manager, nota())).toBe(false);
    expect(canEditNote(owner, nota())).toBe(false);
  });

  it("chi può modificare può sempre anche vedere (edit implica view)", () => {
    const casi: [AuthUser, NoteVisibility][] = [
      [autore, nota()],
      [invitato, nota({ allowedViewerIds: [INVITATO] })],
      [{ ...estraneo, moduleAccess: { notes: "manage" } }, nota({ isPublic: true })],
    ];
    for (const [user, n] of casi) {
      if (canEditNote(user, n)) expect(canViewNote(user, n)).toBe(true);
    }
  });
});

describe("canSetNoteVisibility", () => {
  it("solo il creatore decide condivisione e visibilità", () => {
    expect(canSetNoteVisibility(autore, nota())).toBe(true);
    expect(canSetNoteVisibility(invitato, nota({ allowedViewerIds: [INVITATO] }))).toBe(false);
    expect(canSetNoteVisibility(owner, nota({ isPublic: true }))).toBe(false);
  });
});
