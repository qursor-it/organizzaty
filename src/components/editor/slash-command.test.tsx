// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { collabExtensions } from "@/lib/collab/extensions";
import { SlashCommand } from "./slash-command";

/**
 * Menu `/` su un editor TipTap vero (jsdom): digitazione simulata con
 * insertContent, tasti con keydown sul DOM di ProseMirror. Il popup è montato
 * su document.body, quindi si interroga da lì.
 */

// jsdom non implementa il layout: ProseMirror (scrollIntoView, coordsAtPos)
// chiede i rettangoli di Range ed Element, e la suggestion ne usa uno per il popup.
// Il popup porta in vista la voce selezionata con Element.scrollIntoView.
const emptyRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= emptyRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= emptyRects;
Element.prototype.scrollIntoView ??= () => {};

let editor: Editor | null = null;

function mount(content = "<p></p>") {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: [...collabExtensions({ undoRedo: true }), SlashCommand],
    content,
  });
  editor.commands.focus("end");
  return editor;
}

function press(key: string) {
  editor!.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const menu = () => document.querySelector('[aria-label="Comandi"]');

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

describe("SlashCommand", () => {
  it("/tit + Invio trasforma la riga in un titolo e toglie il testo digitato", async () => {
    const e = mount();
    e.commands.insertContent("/tit");
    await flush();
    expect(menu()?.textContent).toContain("Titolo 1");

    press("Enter");
    await flush();
    // Il <p> finale è di TrailingNode (StarterKit v3), non un a capo di Invio.
    expect(e.getHTML()).toBe("<h1></h1><p></p>");
    expect(e.state.selection.$from.parent.type.name).toBe("heading");
  });

  it("Escape chiude il menu senza toccare il testo", async () => {
    const e = mount();
    e.commands.insertContent("/tab");
    await flush();
    expect(menu()).not.toBeNull();

    press("Escape");
    await flush();
    expect(menu()).toBeNull();
    expect(e.getText()).toBe("/tab");
  });

  it("con le frecce la voce selezionata resta in vista nella lista che scorre", async () => {
    // Lo spy registra su quale elemento viene chiamato.
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    try {
      mount().commands.insertContent("/");
      await flush();
      for (let i = 0; i < 6; i++) press("ArrowDown");
      await flush();

      const selected = menu()!.querySelector('[role="option"][aria-selected="true"]');
      expect(selected).not.toBeNull();
      expect(scrolled.mock.contexts.at(-1)).toBe(selected);
      expect(scrolled.mock.calls.at(-1)).toEqual([{ block: "nearest" }]);
    } finally {
      scrolled.mockRestore();
    }
  });

  it.each([
    ["dentro un blocco di codice", "<pre><code>x</code></pre>"],
    ["attaccato a una parola (URL, percorsi)", "<p>a</p>"],
  ])("non si apre %s", async (_label, content) => {
    const e = mount(content);
    e.commands.insertContent("/tit");
    await flush();
    expect(menu()).toBeNull();
  });
});
