// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as Y from "yjs";
import { NoteSheetPage } from "./note-sheet-page";
import type { NoteData } from "@/modules/notes/note.types";

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const { updateNoteMock } = vi.hoisted(() => ({
  updateNoteMock: vi.fn<
    (state: unknown, formData: FormData) => Promise<{ success?: string; error?: string }>
  >(async () => ({ success: "ok" })),
}));

vi.mock("../actions", () => ({ updateNoteAction: updateNoteMock }));
// Il sidecar non gira in jsdom: sessione sempre in ripiego.
vi.mock("@/components/editor/collab-session", () => ({
  useCollabSession: ({ docName }: { docName: string }) => ({
    mode: "fallback",
    docName,
    ydoc: new Y.Doc(),
    provider: null,
    user: null,
    connection: "disconnected",
    synced: false,
  }),
  useEditingAwareness: () => ({ onFocus() {}, onUpdate() {}, onBlur() {} }),
}));
vi.mock("@/components/editor/collab-presence", () => ({ EditorPresenceCluster: () => null }));
vi.mock("./note-details-panel", () => ({ NoteDetailsPanel: () => null }));
vi.mock("../note-card-menu", () => ({ NoteCardMenu: () => null }));
vi.mock("../recent-notes", () => ({ pushRecentNote: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => cleanup());
beforeEach(() => {
  updateNoteMock.mockClear();
  sessionStorage.clear();
});

const CONTENT = JSON.stringify({
  v: 1,
  rows: ["r1", "r2"],
  cols: ["a", "b"],
  cells: { "r1:a": { input: "2" }, "r2:a": { input: "={r1!a}*3" } },
  colWidths: {},
});

function makeNote(): NoteData {
  return {
    id: "n1",
    authorId: "u1",
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: "Spese",
    type: "SHEET",
    kind: "NOTE",
    content: CONTENT,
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
  };
}

function renderPage(canEdit = true) {
  return render(
    <NoteSheetPage
      note={makeNote()}
      folders={[]}
      clients={[]}
      projects={[]}
      users={[]}
      links={[]}
      attachments={[]}
      canEdit={canEdit}
      isAuthor={canEdit}
      actorId="u1"
    />,
  );
}

function cellAt(row: number, col: number): HTMLElement {
  const rowHeader = screen.getByRole("rowheader", { name: String(row) });
  return within(rowHeader.closest("tr")!).getAllByRole("gridcell")[col];
}

describe("NoteSheetPage", () => {
  it("mostra i valori calcolati dal contenuto salvato", () => {
    renderPage();
    expect(cellAt(2, 0).textContent).toBe("6");
  });

  it("sidecar giù: foglio in sola lettura", () => {
    renderPage();

    expect(screen.queryByRole("button", { name: "Grassetto (Ctrl+B)" })).toBeNull();
    fireEvent.doubleClick(cellAt(1, 1));
    expect(screen.queryByLabelText("Modifica B1")).toBeNull();
  });
});
