// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { Editor } from "@tiptap/react";

// DragHandle registra il plugin in un effect che dipende da queste props:
// se cambiano identita' a ogni render, il plugin viene tolto e rimesso, e
// l'editor riconfigurato (ySync ricostruisce tutto il documento da Yjs).
const received: Record<string, unknown>[] = [];
vi.mock("@tiptap/extension-drag-handle-react", () => ({
  DragHandle: (props: Record<string, unknown>) => {
    received.push(props);
    return null;
  },
}));

import { BlockHandle } from "./block-handle";

afterEach(() => {
  cleanup();
  received.length = 0;
});

describe("BlockHandle", () => {
  it("passa a DragHandle le stesse props a ogni render, cosi' il plugin non viene ri-registrato", () => {
    const editor = { commands: { setMeta: vi.fn() } } as unknown as Editor;
    const { rerender } = render(<BlockHandle editor={editor} />);
    rerender(<BlockHandle editor={editor} />);

    expect(received).toHaveLength(2);
    expect(received[1].onNodeChange).toBe(received[0].onNodeChange);
    expect(received[1].computePositionConfig).toBe(received[0].computePositionConfig);
  });
});
