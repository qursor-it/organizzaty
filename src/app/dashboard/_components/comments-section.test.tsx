// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CommentsSection } from "./comments-section";
import type { CommentData } from "@/modules/comments/comment.types";
import type { CommentState } from "./comments-actions";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: refreshMock }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// L'editor Tiptap non gira in jsdom: lo sostituiamo con una textarea che
// rispetta il contratto (name per il form, onChange col testo).
vi.mock("./comment-editor", () => ({
  CommentEditor: ({ name, onChange }: { name: string; onChange: (v: string) => void }) => (
    <textarea aria-label="editor" name={name} onChange={(e) => onChange(e.target.value)} />
  ),
}));

let addResults: CommentState[] = [];
const addMock = vi.fn<(prev: unknown, fd: FormData) => Promise<CommentState>>(
  async () => addResults.shift() ?? { error: "esauriti" },
);
vi.mock("./comments-actions", () => ({
  addCommentAction: (_prev: unknown, fd: FormData) => addMock(_prev, fd),
  deleteCommentAction: vi.fn(),
}));

function makeComment(over: Partial<CommentData> = {}): CommentData {
  return {
    id: "c1",
    entityType: "task",
    entityId: "t1",
    authorId: "u1",
    authorName: "Luigi",
    body: "Primo commento",
    createdAt: new Date("2026-07-22T10:00:00Z"),
    ...over,
  };
}

afterEach(() => cleanup());
beforeEach(() => {
  addMock.mockClear();
  refreshMock.mockClear();
  addResults = [];
});

function renderSection(comments: CommentData[] = []) {
  return render(
    <CommentsSection
      entityType="task"
      entityId="t1"
      path="/dashboard/task/t1"
      comments={comments}
      currentUserId="u1"
      canDeleteAny={false}
    />,
  );
}

async function submitComment(text: string) {
  fireEvent.change(screen.getByLabelText("editor"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Commenta" }));
  await waitFor(() => expect(addMock).toHaveBeenCalled());
}

describe("CommentsSection — append ottimistico", () => {
  it("il commento creato appare subito, senza aspettare il refresh delle prop", async () => {
    addResults = [
      { success: true, comment: makeComment({ id: "nuovo", body: "Ciao a tutti", authorName: "Admin" }) },
    ];
    renderSection([]);
    expect(screen.getByText("Nessun commento")).toBeTruthy();

    await submitComment("Ciao a tutti");

    // Appare immediatamente dalle risposta dell'action (prop comments ancora []).
    await waitFor(() => expect(screen.getByText("Ciao a tutti")).toBeTruthy());
    expect(screen.getByText("Admin")).toBeTruthy();
    expect(screen.queryByText("Nessun commento")).toBeNull();
  });

  it("due commenti consecutivi appaiono entrambi (l'effect non resta bloccato su success=true)", async () => {
    addResults = [
      { success: true, comment: makeComment({ id: "a", body: "Commento uno" }) },
      { success: true, comment: makeComment({ id: "b", body: "Commento due" }) },
    ];
    renderSection([]);

    await submitComment("Commento uno");
    await waitFor(() => expect(screen.getByText("Commento uno")).toBeTruthy());

    await submitComment("Commento due");
    await waitFor(() => expect(screen.getByText("Commento due")).toBeTruthy());
    expect(screen.getByText("Commento uno")).toBeTruthy();
  });

  it("quando le prop si riallineano dal server la lista non duplica il commento", async () => {
    const created = makeComment({ id: "nuovo", body: "Senza doppioni" });
    addResults = [{ success: true, comment: created }];
    const { rerender } = renderSection([]);

    await submitComment("Senza doppioni");
    await waitFor(() => expect(screen.getByText("Senza doppioni")).toBeTruthy());

    // Arriva il refresh del server: prop con lo stesso commento.
    rerender(
      <CommentsSection
        entityType="task"
        entityId="t1"
        path="/dashboard/task/t1"
        comments={[created]}
        currentUserId="u1"
        canDeleteAny={false}
      />,
    );
    expect(screen.getAllByText("Senza doppioni").length).toBe(1);
  });

  it("in caso di errore non appende nulla e mostra il messaggio", async () => {
    addResults = [{ error: "Permesso negato" }];
    renderSection([makeComment()]);

    await submitComment("Non passerà");

    await waitFor(() => expect(screen.getByText("Permesso negato")).toBeTruthy());
    expect(screen.queryByText("Non passerà")).toBeNull();
    expect(screen.getByText("Primo commento")).toBeTruthy();
  });
});
