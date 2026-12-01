// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ClientNotesGrid } from "./client-notes-grid";
import type { NoteData } from "@/modules/notes/note.types";

vi.mock("@/components/editor/presence-avatars", () => ({ PresenceAvatars: () => null }));
vi.mock("@/components/editor/presence-provider", () => ({
  PresenceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/app/dashboard/note/note-card-menu", () => ({ NoteCardMenu: () => null }));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

afterEach(() => {
  cleanup();
  pushMock.mockClear();
});

function makeNote(over: Partial<NoteData> = {}): NoteData {
  return {
    id: "n1",
    authorId: "u1",
    clientId: "c1",
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: "Nota cliente",
    type: "TEXT",
    kind: "NOTE",
    content: "<p>corpo</p>",
    externalId: null,
    folderId: null,
    sortOrder: 0,
    pinned: false,
    color: null,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date("2026-01-10T10:00:00Z"),
    updatedAt: new Date("2026-01-10T10:00:00Z"),
    deletedAt: null,
    ...over,
  };
}

describe("ClientNotesGrid", () => {
  it("un click sulla card apre l'editor a tutto schermo della nota", () => {
    render(
      <ClientNotesGrid
        notes={[makeNote()]}
        actorId="u1"
        isPrivileged={false}
        userNames={{ u1: "Luca" }}
        users={[]}
        folders={[]}
      />,
    );

    const card = screen.getByText("Nota cliente").closest("[data-note-id]") as HTMLElement;
    fireEvent.pointerDown(card, { clientX: 10, clientY: 10, pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });

    expect(pushMock).toHaveBeenCalledWith("/dashboard/note/n1");
  });

  it("nessuna nota mostra il messaggio vuoto", () => {
    render(
      <ClientNotesGrid notes={[]} actorId="u1" isPrivileged={false} userNames={{}} users={[]} folders={[]} />,
    );
    expect(screen.getByText("Nessuna nota")).toBeTruthy();
  });
});
