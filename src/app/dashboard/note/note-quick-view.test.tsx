// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { NoteQuickView } from "./note-quick-view";
import type { NoteData } from "@/modules/notes/note.types";

// Stub jsdom per Radix Popover/DropdownMenu (ResizeObserver) e cmdk (scrollIntoView)
// — stesso setup di note-card-menu.test.tsx, riusato qui perché la quick-view
// monta un NoteCardMenu al suo interno.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

vi.mock("./actions", () => ({
  setNotePinnedAction: vi.fn(async () => ({ ok: true as const })),
  setNoteColorAction: vi.fn(async () => ({ ok: true as const })),
  renameNoteAction: vi.fn(async () => ({ ok: true as const })),
  moveNoteToFolderAction: vi.fn(async () => ({ ok: true as const })),
  setNoteVisibilityAction: vi.fn(async () => ({ ok: true as const })),
  deleteNoteAction: vi.fn(async () => ({ success: "ok" })),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => cleanup());

function makeNote(over: Partial<NoteData> = {}): NoteData {
  return {
    id: "n1",
    authorId: "u1",
    clientId: null,
    leadId: null,
    projectId: null,
    quoteId: null,
    invoiceId: null,
    title: "Nota",
    type: "TEXT",
    kind: "NOTE",
    content: "<p>contenuto</p>",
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

/** Lascia girare l'effect (differito via setTimeout(0)) con cui Radix registra
 * il listener document-level di dismissal — v. @radix-ui/react-dismissable-layer
 * `usePointerDownOutside`. Senza aspettarlo il popover non avrebbe ancora
 * agganciato la rilevazione "fuori", e il probe non riprodurrebbe il bug. */
function tick() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

/**
 * Harness minimale che riproduce la stessa forma di stato usata da
 * note-board.tsx (noteId + anchorEl catturato dal `currentTarget` del click,
 * v. `openCard`/`onCardPointerDown`): due card reali con `data-note-id`
 * (l'attributo che note-quick-view.tsx usa per riconoscere "un'altra card"
 * nel guard `onPointerDownOutside`) e lo switch diretto sul pointerup.
 */
function Harness() {
  const notes: Record<"a" | "b", NoteData> = {
    a: makeNote({ id: "a", title: "Nota A" }),
    b: makeNote({ id: "b", title: "Nota B" }),
  };
  const [quickView, setQuickView] = useState<{ noteId: "a" | "b"; anchorEl: HTMLElement } | null>(
    null,
  );

  return (
    <div>
      <div
        data-note-id="a"
        onPointerUp={(e) => setQuickView({ noteId: "a", anchorEl: e.currentTarget })}
      >
        card a
      </div>
      <div
        data-note-id="b"
        onPointerUp={(e) => setQuickView({ noteId: "b", anchorEl: e.currentTarget })}
      >
        card b
      </div>
      <NoteQuickView
        note={quickView ? notes[quickView.noteId] : null}
        anchorEl={quickView?.anchorEl ?? null}
        open={quickView !== null}
        onOpenChange={(open) => {
          if (!open) setQuickView(null);
        }}
        canEdit={false}
        isAuthor={false}
        users={[]}
        folders={[]}
      />
    </div>
  );
}

describe("NoteQuickView — switch diretto tra card (bug: doppio click)", () => {
  it("un click sulla seconda card sostituisce subito il contenuto, senza bisogno di un secondo click", async () => {
    render(<Harness />);
    const cardA = screen.getByText("card a");
    fireEvent.pointerDown(cardA, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(cardA, { pointerType: "mouse" });
    // Lascia registrare il listener di dismissal di Radix sul popover già
    // aperto (nota A) prima di interagire con la card B — altrimenti il
    // pointerdown "fuori" differito (v. deferPointerDownOutside) non è
    // ancora agganciato e il test non riprodurrebbe la sequenza reale.
    await tick();
    expect(screen.getByText("Nota A")).toBeTruthy();

    const cardB = screen.getByText("card b");
    fireEvent.pointerDown(cardB, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(cardB, { pointerType: "mouse" });
    // Radix genera un native 'click' dopo pointerdown+pointerup sullo stesso
    // target: è il momento in cui la dismissal differita di A verrebbe
    // eseguita (v. commento in note-quick-view.tsx).
    fireEvent.click(cardB);
    await tick();

    expect(screen.getByText("Nota B")).toBeTruthy();
    expect(screen.queryByText("Nota A")).toBeNull();
  });
});
