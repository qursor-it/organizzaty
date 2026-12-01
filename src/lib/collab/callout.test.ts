// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { collabExtensions } from "./extensions";

let editor: Editor | null = null;

function mount(content: string) {
  editor = new Editor({ extensions: collabExtensions({ undoRedo: true }), content });
  editor.commands.setTextSelection(3);
  return editor;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("Callout", () => {
  it("setCallout avvolge il paragrafo; dentro un callout cambia solo la variante", () => {
    const e = mount("<p>Nota</p>");
    e.commands.setCallout("warning");
    expect(e.getHTML()).toContain('<div data-variant="warning" data-type="callout"><p>Nota</p></div>');

    e.commands.setCallout("success");
    expect(e.getHTML()).toContain('<div data-variant="success" data-type="callout"><p>Nota</p></div>');
  });

  it("toggleCallout dentro un callout lo toglie", () => {
    const e = mount('<div data-type="callout" data-variant="info"><p>Nota</p></div>');
    e.commands.toggleCallout();
    expect(e.getHTML()).not.toContain("callout");
    expect(e.getHTML()).toContain("<p>Nota</p>");
  });

  it("una variante sconosciuta (HTML scritto da fuori) torna info", () => {
    const e = mount('<div data-type="callout" data-variant="javascript:x"><p>Nota</p></div>');
    expect(e.getHTML()).toContain('data-variant="info"');
  });
});
