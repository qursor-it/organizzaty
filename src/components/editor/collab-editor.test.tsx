// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

/**
 * Editor di ripiego di CollabEditor (session.mode "fallback"): è lo stato di
 * sidecar giù, con cornice, toolbar propria e avviso "offline".
 */

vi.mock("@/components/editor/collab-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/editor/collab-session")>()),
  useCollabSession: () => ({ mode: "fallback" }),
}));
// DragHandle di TipTap vuole il layout: qui basta sapere se la maniglia c'è.
vi.mock("@/components/editor/block-handle", () => ({ BlockHandle: () => <div data-testid="block-handle" /> }));

import { CollabEditor } from "./collab-editor";

const BOLD = "Grassetto (Ctrl+B)";

function renderPageEditor(onEditorReady = vi.fn()) {
  const view = render(
    <CollabEditor
      docName="note:1"
      fallbackName="content"
      fallbackValue="<p>ciao</p>"
      chromeless
      blockHandle
      slashHint
      onEditorReady={onEditorReady}
    />,
  );
  return { ...view, onEditorReady };
}

afterEach(() => cleanup());

describe("CollabEditor, editor di ripiego", () => {
  it("a sidecar giù: cornice, toolbar propria e avviso offline", async () => {
    const { container, onEditorReady } = renderPageEditor();

    await waitFor(() => expect(screen.getByTitle(BOLD)).toBeTruthy());
    expect(container.querySelector(".border-input")).toBeTruthy();
    expect(screen.getByText(/offline/)).toBeTruthy();
    expect(screen.queryByTestId("block-handle")).toBeNull();
    expect(onEditorReady).not.toHaveBeenCalled();
  });
});
