// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NoteCardMenu } from "./note-card-menu";
import type { NoteData } from "@/modules/notes/note.types";

// Stub jsdom per Radix DropdownMenu/Popover (ResizeObserver) e cmdk (scrollIntoView).
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const { setNotePinnedActionMock, setNoteColorActionMock, duplicateNoteActionMock, pushMock } =
  vi.hoisted(() => ({
    setNotePinnedActionMock: vi.fn(async () => ({ ok: true as const })),
    setNoteColorActionMock: vi.fn(async () => ({ ok: true as const })),
    duplicateNoteActionMock: vi.fn(async () => ({ ok: true as const, id: "copy" })),
    pushMock: vi.fn(),
  }));
vi.mock("./actions", () => ({
  setNotePinnedAction: setNotePinnedActionMock,
  setNoteColorAction: setNoteColorActionMock,
  renameNoteAction: vi.fn(async () => ({ ok: true })),
  moveNoteToFolderAction: vi.fn(async () => ({ ok: true })),
  setNoteVisibilityAction: vi.fn(async () => ({ ok: true })),
  deleteNoteAction: vi.fn(async () => ({ success: "ok" })),
  duplicateNoteAction: duplicateNoteActionMock,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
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
    title: "Appunti",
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

// Radix apre il DropdownMenuTrigger su `pointerdown` (mai su `click`): un
// fireEvent.click da solo non lo aprirebbe mai (v. @radix-ui/react-dropdown-menu).
function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Azioni nota" }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}

describe("NoteCardMenu — Fissa/Rilascia", () => {
  it.each([
    { pinned: false, label: "Fissa", expected: true },
    { pinned: true, label: "Rilascia", expected: false },
  ])("«$label» chiama setNotePinnedAction($expected)", async ({ pinned, label, expected }) => {
    setNotePinnedActionMock.mockClear();
    render(
      <NoteCardMenu
        note={makeNote({ pinned })}
        canEdit
        isAuthor
        users={[]}
        folders={[]}
      />,
    );
    openMenu();
    fireEvent.click(await screen.findByText(label));
    expect(setNotePinnedActionMock).toHaveBeenCalledWith("n1", expected);
  });
});

describe("NoteCardMenu — Colore", () => {
  it.each([
    { itemLabel: "Nessuno", expected: null },
    { itemLabel: "Blu", expected: "blue" },
  ])("«$itemLabel» chiama setNoteColorAction($expected)", async ({ itemLabel, expected }) => {
    setNoteColorActionMock.mockClear();
    render(<NoteCardMenu note={makeNote()} canEdit isAuthor users={[]} folders={[]} />);
    openMenu();
    fireEvent.click(await screen.findByText("Colore"));
    fireEvent.click(await screen.findByText(itemLabel));
    expect(setNoteColorActionMock).toHaveBeenCalledWith("n1", expected);
  });
});

describe("NoteCardMenu — Elimina", () => {
  it("una cancellazione riuscita chiama onDeleted (chiusura immediata della quick-view chiamante)", async () => {
    const onDeleted = vi.fn();
    render(
      <NoteCardMenu note={makeNote()} canEdit isAuthor users={[]} folders={[]} onDeleted={onDeleted} />,
    );
    openMenu();
    fireEvent.click(await screen.findByText("Elimina"));
    fireEvent.click(await screen.findByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
  });
});

describe("NoteCardMenu — Duplica", () => {
  // Disponibile anche in sola lettura: copiare non modifica l'originale.
  it.each([
    { openDuplicate: false, navigates: false },
    { openDuplicate: true, navigates: true },
  ])(
    "openDuplicate=$openDuplicate: duplica la nota e naviga alla copia solo se richiesto",
    async ({ openDuplicate, navigates }) => {
      duplicateNoteActionMock.mockClear();
      pushMock.mockClear();
      render(
        <NoteCardMenu
          note={makeNote({ authorId: "other" })}
          canEdit={false}
          isAuthor={false}
          users={[]}
          folders={[]}
          openDuplicate={openDuplicate}
        />,
      );
      openMenu();
      fireEvent.click(await screen.findByText("Duplica"));
      await waitFor(() => expect(duplicateNoteActionMock).toHaveBeenCalledWith("n1"));
      if (navigates) {
        await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard/note/copy"));
      } else {
        expect(pushMock).not.toHaveBeenCalled();
      }
    },
  );
});

describe("NoteCardMenu — sola lettura", () => {
  it("senza permesso di modifica mostra solo Apri e Copia link", async () => {
    render(
      <NoteCardMenu
        note={makeNote({ authorId: "other" })}
        canEdit={false}
        isAuthor={false}
        users={[]}
        folders={[]}
      />,
    );
    openMenu();
    expect(await screen.findByText("Apri")).toBeTruthy();
    expect(screen.getByText("Copia link")).toBeTruthy();
    expect(screen.queryByText("Rinomina")).toBeNull();
    expect(screen.queryByText("Sposta in cartella…")).toBeNull();
    expect(screen.queryByText("Fissa")).toBeNull();
    expect(screen.queryByText("Elimina")).toBeNull();
    expect(screen.queryByText("Visibilità")).toBeNull();
  });
});
