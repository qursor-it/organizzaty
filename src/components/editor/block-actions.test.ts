// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { collabExtensions } from "@/lib/collab/extensions";
import { canTurnInto, deleteBlock, duplicateBlock, insertBelowWithSlash, selectInside, type BlockTarget } from "./block-actions";
import { TURN_INTO_OPTIONS } from "./turn-into";

let editor: Editor | null = null;

function mount(content: string) {
  editor = new Editor({ extensions: collabExtensions({ undoRedo: true }), content });
  return editor;
}

/** Il blocco di primo livello n-esimo, come lo passerebbe il drag handle. */
function block(e: Editor, index: number): BlockTarget {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += e.state.doc.child(i).nodeSize;
  return { node: e.state.doc.child(index), pos };
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("azioni della maniglia", () => {
  it("Duplica copia il blocco subito sotto", () => {
    const e = mount("<p>uno</p><h2>due</h2>");
    duplicateBlock(e, block(e, 1));
    // Il <p> finale è di TrailingNode (StarterKit v3).
    expect(e.getHTML()).toBe("<p>uno</p><h2>due</h2><h2>due</h2><p></p>");
  });

  it("Elimina toglie solo quel blocco", () => {
    const e = mount("<p>uno</p><ul><li><p>due</p></li></ul><p>tre</p>");
    deleteBlock(e, block(e, 1));
    expect(e.getHTML()).toBe("<p>uno</p><p>tre</p>");
  });

  it("+ apre il menu / su una riga nuova sotto il blocco", () => {
    const e = mount("<p>uno</p><p>tre</p>");
    insertBelowWithSlash(e, block(e, 0));
    expect(e.getHTML()).toBe("<p>uno</p><p>/</p><p>tre</p>");
  });

  it("+ su un paragrafo vuoto apre il menu lì, senza righe in più", () => {
    const e = mount("<p>uno</p><p></p>");
    insertBelowWithSlash(e, block(e, 1));
    expect(e.getHTML()).toBe("<p>uno</p><p>/</p>");
  });

  it("Trasforma in agisce sul blocco della maniglia, non su quello del cursore", () => {
    const e = mount("<p>uno</p><p>due</p>");
    e.commands.setTextSelection(2);
    if (selectInside(e, block(e, 1))) TURN_INTO_OPTIONS.find((o) => o.id === "heading1")!.run(e);
    expect(e.getHTML()).toBe("<p>uno</p><h1>due</h1><p></p>");
  });

  it("se il documento è cambiato e alla posizione c'è un altro tipo di blocco, non fa nulla", () => {
    const e = mount("<p>uno</p><h2>due</h2>");
    const stale = block(e, 1);
    e.commands.setContent("<p>uno</p><p>altro</p>");
    expect(deleteBlock(e, stale)).toBe(false);
    expect(e.getHTML()).toBe("<p>uno</p><p>altro</p>");
  });

  it.each([
    ["<p>x</p>", true],
    ["<ul><li><p>x</p></li></ul>", true],
    ["<hr>", false],
    ["<table><tbody><tr><td><p>x</p></td></tr></tbody></table>", false],
  ])("Trasforma in disponibile per %s → %s", (content, expected) => {
    const e = mount(content);
    expect(canTurnInto(e.state.doc.child(0))).toBe(expected);
  });
});
