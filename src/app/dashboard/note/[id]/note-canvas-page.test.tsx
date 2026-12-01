// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { flushPendingSaves } from "@/lib/pending-saves";
import { NoteCanvasPage } from "./note-canvas-page";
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

// Excalidraw e il sidecar non girano in jsdom: sessione sempre in ripiego
// (sidecar giù) e due canvas finti che dicono quale ramo la pagina ha scelto.
vi.mock("@/components/editor/canvas-collab-editor", () => ({
  useCanvasCollabSession: ({ docName }: { docName: string }) => ({
    mode: "fallback",
    docName,
    provider: null,
    user: null,
    connection: "disconnected",
    synced: false,
  }),
  CanvasExcalidraw: () => null,
  CanvasSyncLabel: () => null,
  CanvasExcalidrawStatic: () => <div data-testid="canvas-static" />,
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

function makeNote(): NoteData {
  return {
    id: "n1",
    authorId: "u1",
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: "Schema",
    type: "CANVAS",
    kind: "NOTE",
    content: "[]",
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
    <NoteCanvasPage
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

describe("NoteCanvasPage — layout", () => {
  it("il canvas usa tutta la larghezza dello schermo, oltre il limite delle pagine", () => {
    const { container } = renderPage();

    // Il layout della dashboard toglie il suo max-w alle pagine con data-full-width.
    expect(container.firstElementChild?.hasAttribute("data-full-width")).toBe(true);
  });
});

describe("NoteCanvasPage - sidecar giù", () => {
  it("canvas in sola lettura", () => {
    renderPage();

    expect(screen.getByTestId("canvas-static")).toBeTruthy();
  });
});

describe("NoteCanvasPage: titolo", () => {
  it("chiudendo l'app mentre si rinomina, il titolo si salva subito", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Schema" }));
    fireEvent.change(screen.getByDisplayValue("Schema"), { target: { value: "Schema nuovo" } });

    await flushPendingSaves();

    expect(updateNoteMock).toHaveBeenCalledOnce();
    expect(updateNoteMock.mock.calls[0][1].get("title")).toBe("Schema nuovo");
  });
});
