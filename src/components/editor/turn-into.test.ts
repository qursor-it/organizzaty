// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { collabExtensions } from "@/lib/collab/extensions";
import { currentTurnInto, TURN_INTO_OPTIONS } from "./turn-into";

let editor: Editor | null = null;

function mount(content: string) {
  editor = new Editor({ extensions: collabExtensions({ undoRedo: true }), content });
  // Cursore dentro il primo testo del documento.
  editor.commands.setTextSelection(3);
  return editor;
}

const option = (id: string) => TURN_INTO_OPTIONS.find((o) => o.id === id)!;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("Trasforma in", () => {
  it.each([
    ["voce di lista → testo esce dalla lista", "<ul><li><p>uno</p></li></ul>", "paragraph", "<p>uno</p>"],
    ["checklist → titolo", '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>uno</p></li></ul>', "heading2", "<h2>uno</h2>"],
    ["citazione → lista numerata", "<blockquote><p>uno</p></blockquote>", "orderedList", "<ol><li><p>uno</p></li></ol>"],
    ["titolo → checklist", "<h1>uno</h1>", "taskList", 'data-type="taskList"'],
  ])("%s", (_label, content, target, expected) => {
    const e = mount(content);
    option(target).run(e);
    expect(e.getHTML()).toContain(expected);
    expect(currentTurnInto(e)?.id).toBe(target);
  });

  it("su una voce di lista l'etichetta è la lista, non «Testo»", () => {
    expect(currentTurnInto(mount("<ul><li><p>uno</p></li></ul>"))?.id).toBe("bulletList");
  });
});
