// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createNoteFolderAction } from "./folder-actions";
import { NoteTreePanel } from "./note-tree-panel";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { BoardLocation } from "./note-location";

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

// La creazione cartella tocca DB/auth: mock per evitarne l'import a runtime.
vi.mock("./folder-actions", () => ({
  createNoteFolderAction: vi.fn(async () => ({})),
}));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

afterEach(() => cleanup());
beforeEach(() => pushMock.mockClear());

function renderPanel(
  activeLocation: BoardLocation,
  over: Partial<React.ComponentProps<typeof NoteTreePanel>> = {},
) {
  return render(
    <NoteTreePanel
      folders={[]}
      folderCounts={{}}
      clients={[]}
      clientCounts={{}}
      totalNotes={0}
      trashCount={0}
      activeLocation={activeLocation}
      q=""
      isPrivileged={false}
      actorId="u1"
      users={[]}
      {...over}
    />,
  );
}

describe("NoteTreePanel — ricerca da view=recent/clients", () => {
  it("su «Aperte di recente» la ricerca droppa view (atterra su Tutte le note)", async () => {
    renderPanel({ type: "recent" });
    fireEvent.change(screen.getByPlaceholderText("Cerca nelle note…"), {
      target: { value: "fattura" },
    });

    await waitFor(() => expect(pushMock).toHaveBeenCalled(), { timeout: 1000 });
    const url = new URL(pushMock.mock.calls.at(-1)![0], "http://localhost");
    expect(url.searchParams.get("q")).toBe("fattura");
    expect(url.searchParams.has("view")).toBe(false);
  });

  it("su «Tutti i clienti» la ricerca droppa view/client", async () => {
    renderPanel({ type: "clients-index" });
    fireEvent.change(screen.getByPlaceholderText("Cerca nelle note…"), {
      target: { value: "fattura" },
    });

    await waitFor(() => expect(pushMock).toHaveBeenCalled(), { timeout: 1000 });
    const url = new URL(pushMock.mock.calls.at(-1)![0], "http://localhost");
    expect(url.searchParams.get("q")).toBe("fattura");
    expect(url.searchParams.has("view")).toBe(false);
    expect(url.searchParams.has("client")).toBe(false);
  });

  it("su «Tutte le note» la ricerca resta lì (nessun view da droppare)", async () => {
    renderPanel({ type: "all" });
    fireEvent.change(screen.getByPlaceholderText("Cerca nelle note…"), {
      target: { value: "fattura" },
    });

    await waitFor(() => expect(pushMock).toHaveBeenCalled(), { timeout: 1000 });
    const url = new URL(pushMock.mock.calls.at(-1)![0], "http://localhost");
    expect(url.searchParams.get("q")).toBe("fattura");
  });
});

describe("NoteTreePanel — Knowledge Base", () => {
  const kbProps = { kind: "KNOWLEDGE", basePath: "/dashboard/knowledge" } as const;
  const kbFolder: NoteFolderData = {
    id: "kb1",
    name: "Procedure",
    kind: "KNOWLEDGE",
    parentId: null,
    createdById: "u1",
    sortOrder: 0,
    isPublic: true,
    allowedViewerIds: [],
    createdAt: new Date("2026-01-10T10:00:00Z"),
  };

  it("la ricerca resta sulla board KB", async () => {
    renderPanel({ type: "all" }, kbProps);
    fireEvent.change(screen.getByPlaceholderText("Cerca nella knowledge base…"), {
      target: { value: "onboarding" },
    });

    await waitFor(() => expect(pushMock).toHaveBeenCalled(), { timeout: 1000 });
    const url = new URL(pushMock.mock.calls.at(-1)![0], "http://localhost");
    expect(url.pathname).toBe("/dashboard/knowledge");
    expect(url.searchParams.get("q")).toBe("onboarding");
  });

  it("una cartella KB apre la propria vista nella board KB", () => {
    renderPanel({ type: "all" }, { ...kbProps, folders: [kbFolder] });
    expect(screen.getByRole("link", { name: /Procedure/ }).getAttribute("href")).toBe(
      "/dashboard/knowledge?folder=kb1",
    );
  });

  it("la nuova cartella di primo livello nasce nella sezione KB", async () => {
    renderPanel({ type: "all" }, kbProps);
    fireEvent.click(screen.getByRole("button", { name: /Nuova cartella/ }));
    fireEvent.change(screen.getByPlaceholderText("Nome…"), { target: { value: "Procedure" } });
    fireEvent.click(screen.getByRole("button", { name: "Crea cartella" }));

    await waitFor(() => expect(createNoteFolderAction).toHaveBeenCalled());
    const formData = vi.mocked(createNoteFolderAction).mock.calls.at(-1)![1];
    expect(formData.get("kind")).toBe("KNOWLEDGE");
    expect(formData.get("name")).toBe("Procedure");
  });
});
