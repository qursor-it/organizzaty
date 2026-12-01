// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { flushPendingSaves } from "@/lib/pending-saves";
import { clearNoteDraft, keepNoteDraft, readNoteDraft } from "./note-draft";
import { NoteEditorPage } from "./note-editor-page";
import type { NoteData } from "@/modules/notes/note.types";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const { updateNoteMock, deleteNoteMock } = vi.hoisted(() => ({
  updateNoteMock: vi.fn<
    (state: unknown, formData: FormData) => Promise<{ success?: string; error?: string }>
  >(async () => ({ success: "ok" })),
  deleteNoteMock: vi.fn<
    (state: unknown, formData: FormData) => Promise<{ success?: string; error?: string }>
  >(async () => ({ success: "ok" })),
}));

vi.mock("../actions", () => ({
  updateNoteAction: updateNoteMock,
  deleteNoteAction: deleteNoteMock,
  assignNoteClientAction: vi.fn(async () => ({ ok: true })),
  assignNoteProjectAction: vi.fn(async () => ({ ok: true })),
  unlinkNoteProjectAction: vi.fn(async () => ({ ok: true })),
  moveNoteToFolderAction: vi.fn(async () => ({ ok: true })),
  setNoteVisibilityAction: vi.fn(async () => ({ ok: true })),
  renameNoteAction: vi.fn(async () => ({ ok: true })),
  setNotePinnedAction: vi.fn(async () => ({ ok: true })),
  setNoteColorAction: vi.fn(async () => ({ ok: true })),
}));

// L'editor collaborativo apre WebSocket/fetch reali: mock che espone
// onFallbackChange come farebbe il FallbackEditor con il sidecar giù, ed
// espone `editable` per verificare il gate di sola lettura.
vi.mock("@/components/editor/collab-editor", () => ({
  CollabEditor: (props: {
    onFallbackChange?: (html: string) => void;
    editable?: boolean;
    fallbackValue?: string;
  }) => (
    <div data-testid="collab-editor" data-editable={String(props.editable)} data-fallback={props.fallbackValue}>
      <button type="button" onClick={() => props.onFallbackChange?.("<p>contenuto offline</p>")}>
        simula-fallback
      </button>
    </div>
  ),
}));
vi.mock("@/components/editor/presence-avatars", () => ({ PresenceAvatars: () => null }));
// AttachmentSection importa attachment-actions.ts ("use server", requireUser →
// next-auth): non mockato, l'import reale rompe la collection del file su
// Node 22 (ERR_MODULE_NOT_FOUND risolvendo "next/server" senza estensione,
// dentro next-auth/lib/env.js) — irrilevante per questi test, si stubba via.
vi.mock("@/app/dashboard/_components/attachment-section", () => ({ AttachmentSection: () => null }));
vi.mock("@/components/editor/presence-provider", () => ({
  PresenceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../recent-notes", () => ({ pushRecentNote: vi.fn() }));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => cleanup());
beforeEach(() => {
  updateNoteMock.mockClear();
  deleteNoteMock.mockClear();
  // Il pannello Dettagli persiste aperto/chiuso in localStorage (v.
  // DETAILS_STORAGE_KEY): senza reset un test che lo apre e non lo richiude
  // farebbe partire il successivo già aperto, con esiti sbagliati sul toggle.
  localStorage.clear();
  sessionStorage.clear();
});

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
    content: "<p>vecchio</p>",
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

function renderPage(over: Partial<Parameters<typeof NoteEditorPage>[0]> = {}) {
  return render(
    <NoteEditorPage
      note={makeNote()}
      folders={[]}
      clients={[]}
      projects={[]}
      users={[]}
      links={[]}
      attachments={[]}
      canEdit
      isAuthor
      actorId="u1"
      {...over}
    />,
  );
}

// Timer REALI (niente vi.useFakeTimers): il debounce di useAutoSave (1000ms)
// gira in background e si verifica con waitFor — i timer finti hanno mostrato
// interferenze intermittenti con lo scheduler di React tra file di test
// diversi eseguiti in parallelo (stesso worker vitest), un rischio che qui non
// vale la pena correre per verificare solo "il contenuto arriva nella FormData".
describe("NoteEditorPage — editor di fallback (WS giù)", () => {
  it("una modifica nel fallback viene inclusa nell'autosave (content nella FormData)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "simula-fallback" }));

    await waitFor(() => expect(updateNoteMock).toHaveBeenCalled(), { timeout: 2000 });
    const fd = updateNoteMock.mock.calls.at(-1)![1] as FormData;
    expect(fd.get("content")).toBe("<p>contenuto offline</p>");
    expect(fd.get("id")).toBe("n1");
  });

  it("chiudendo l'app prima della pausa il testo si salva subito", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "simula-fallback" }));

    await flushPendingSaves();

    expect(updateNoteMock).toHaveBeenCalledOnce();
    expect(updateNoteMock.mock.calls[0][1].get("content")).toBe("<p>contenuto offline</p>");
  });

  it("uscendo dalla pagina prima della pausa il testo si salva lo stesso", async () => {
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "simula-fallback" }));
    unmount();

    await waitFor(() => expect(updateNoteMock).toHaveBeenCalledOnce());
    expect(updateNoteMock.mock.calls[0][1].get("content")).toBe("<p>contenuto offline</p>");
  });

  it("uscendo senza modifiche non salva niente", async () => {
    const { unmount } = renderPage();
    unmount();
    await new Promise((r) => setTimeout(r, 50));

    expect(updateNoteMock).not.toHaveBeenCalled();
  });

  it("ricaricando prima della pausa titolo e testo partono con una fetch keepalive", () => {
    const fetchMock = vi.fn(async () => new Response(null));
    vi.stubGlobal("fetch", fetchMock);
    try {
      renderPage();
      // Senza modifiche, niente.
      window.dispatchEvent(new Event("pagehide"));
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText("Titolo"), { target: { value: "Titolo nuovo" } });
      fireEvent.click(screen.getByRole("button", { name: "simula-fallback" }));
      window.dispatchEvent(new Event("pagehide"));

      expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/v1/notes/n1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Titolo nuovo", content: "<p>contenuto offline</p>" }),
        keepalive: true,
      });
      // E la bozza per la pagina ricaricata, che arriva col contenuto di prima.
      expect(readNoteDraft("n1")).toEqual({ title: "Titolo nuovo", content: "<p>contenuto offline</p>" });
    } finally {
      vi.unstubAllGlobals();
      clearNoteDraft("n1");
    }
  });

  it("riaperta dopo la ricarica, riparte dalla bozza e la salva", async () => {
    keepNoteDraft("n1", { title: "Titolo nuovo", content: "<p>riga non salvata</p>" });
    renderPage();

    expect((screen.getByLabelText("Titolo") as HTMLInputElement).value).toBe("Titolo nuovo");
    expect(screen.getByTestId("collab-editor").dataset.fallback).toBe("<p>riga non salvata</p>");
    await waitFor(() => expect(updateNoteMock).toHaveBeenCalledOnce(), { timeout: 2000 });
    const fd = updateNoteMock.mock.calls[0][1];
    expect([fd.get("title"), fd.get("content")]).toEqual(["Titolo nuovo", "<p>riga non salvata</p>"]);
    // Salvata, la bozza non serve più.
    await waitFor(() => expect(readNoteDraft("n1")).toBeNull());
  });

  it("senza modifiche nel fallback l'autosave NON invia content (resta gestito dal collab)", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Titolo"), { target: { value: "Titolo nuovo" } });

    await waitFor(() => expect(updateNoteMock).toHaveBeenCalled(), { timeout: 2000 });
    const fd = updateNoteMock.mock.calls.at(-1)![1] as FormData;
    expect(fd.get("content")).toBeNull();
  });
});

describe("NoteEditorPage — sola lettura", () => {
  it("senza permesso di modifica il titolo è disabilitato e l'editor non editabile", () => {
    renderPage({ canEdit: false, isAuthor: false, note: makeNote({ authorId: "other" }) });

    expect((screen.getByLabelText("Titolo") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("collab-editor").dataset.editable).toBe("false");
  });
});

describe("NoteEditorPage — sincronizzazione titolo da rinomina esterna", () => {
  it("un nuovo note.title (es. rinomina dal kebab + router.refresh) risincronizza l'input", () => {
    const { rerender } = renderPage({ note: makeNote({ title: "Vecchio" }) });
    expect((screen.getByLabelText("Titolo") as HTMLInputElement).value).toBe("Vecchio");

    rerender(
      <NoteEditorPage
        note={makeNote({ title: "Nuovo" })}
        folders={[]}
        clients={[]}
        projects={[]}
        users={[]}
        links={[]}
        attachments={[]}
        canEdit
        isAuthor
        actorId="u1"
      />,
    );

    expect((screen.getByLabelText("Titolo") as HTMLInputElement).value).toBe("Nuovo");
  });

  it("una modifica locale non salvata non viene sovrascritta da un note.title esterno invariato", async () => {
    const { rerender } = renderPage({ note: makeNote({ title: "Vecchio" }) });
    fireEvent.change(screen.getByLabelText("Titolo"), { target: { value: "Sto scrivendo" } });

    // Un secondo render con LO STESSO note.title (es. un refresh innescato da
    // un'altra azione, pin/colore) non deve disfare la modifica in corso.
    rerender(
      <NoteEditorPage
        note={makeNote({ title: "Vecchio" })}
        folders={[]}
        clients={[]}
        projects={[]}
        users={[]}
        links={[]}
        attachments={[]}
        canEdit
        isAuthor
        actorId="u1"
      />,
    );

    expect((screen.getByLabelText("Titolo") as HTMLInputElement).value).toBe("Sto scrivendo");

    // Flush deterministico del salvataggio in sospeso (Ctrl+S): niente timer
    // reale lasciato pendente tra un test e l'altro dello stesso file.
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(updateNoteMock).toHaveBeenCalled());
  });
});

describe("NoteEditorPage — pannello Dettagli", () => {
  it("il toggle apre e richiude il pannello", () => {
    renderPage();
    expect(screen.queryByText("Cliente")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Dettagli" }));
    expect(screen.getByText("Cliente")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Dettagli" }));
    expect(screen.queryByText("Cliente")).toBeNull();
  });

  it("cartella non visibile all'attore: «Cartella riservata», non «Nessuna cartella»", () => {
    renderPage({ note: makeNote({ folderId: "cartella-non-visibile" }), folders: [] });
    fireEvent.click(screen.getByRole("button", { name: "Dettagli" }));
    expect(screen.getByText("Cartella riservata")).toBeTruthy();
    expect(screen.queryByText("Nessuna cartella")).toBeNull();
  });

  it("«Elimina nota» elimina e naviga alla board", async () => {
    renderPage({ note: makeNote({ folderId: null, clientId: null }) });

    fireEvent.click(screen.getByRole("button", { name: "Dettagli" }));
    fireEvent.click(screen.getByRole("button", { name: "Elimina nota" }));
    fireEvent.click(await screen.findByRole("button", { name: "Elimina" }));

    await waitFor(() => expect(deleteNoteMock).toHaveBeenCalled());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard/note"));
  });

  it("«Elimina» dal menu ⋮ naviga alla cartella invece di restare sulla nota cancellata", async () => {
    renderPage({ note: makeNote({ folderId: null, clientId: null }) });

    fireEvent.pointerDown(screen.getByRole("button", { name: "Azioni nota" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Elimina" }));
    fireEvent.click(await screen.findByRole("button", { name: "Elimina" }));

    await waitFor(() => expect(deleteNoteMock).toHaveBeenCalled());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard/note"));
  });

  it("il combobox Progetto elenca solo i progetti del cliente selezionato", () => {
    renderPage({
      note: makeNote({ clientId: "c1" }),
      clients: [
        { id: "c1", name: "ACME" },
        { id: "c2", name: "Globex" },
      ],
      projects: [
        { id: "p1", name: "Sito ACME", clientId: "c1" },
        { id: "p2", name: "App Globex", clientId: "c2" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Dettagli" }));

    // Cliente è il primo combobox del pannello, Progetto il secondo.
    fireEvent.click(screen.getAllByRole("combobox")[1]);

    expect(screen.getByText("Sito ACME")).toBeTruthy();
    expect(screen.queryByText("App Globex")).toBeNull();
  });
});

describe("NoteEditorPage — chip Progetto della top bar", () => {
  it("elenca solo i progetti del cliente della nota", () => {
    renderPage({
      note: makeNote({ clientId: "c1" }),
      clients: [
        { id: "c1", name: "ACME" },
        { id: "c2", name: "Globex" },
      ],
      projects: [
        { id: "p1", name: "Sito ACME", clientId: "c1" },
        { id: "p2", name: "App Globex", clientId: "c2" },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Assegna progetto" }));

    expect(screen.getByText("Sito ACME")).toBeTruthy();
    expect(screen.queryByText("App Globex")).toBeNull();
  });
});
