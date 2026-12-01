// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { collabExtensions } from "@/lib/collab/extensions";
import { debounceSearch, NoteLinkSuggestion } from "./note-link-suggestion";

// jsdom non fa layout: ProseMirror chiede i rettangoli per scroll e popup.
const emptyRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= emptyRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= emptyRects;
// Il popup porta in vista la voce selezionata.
Element.prototype.scrollIntoView ??= () => {};

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("debounceSearch", () => {
  it("una sola ricerca per raffica di tasti, con l'ultima query; tutte le attese ricevono quel risultato", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async (q: string) => [{ id: q, title: q, kind: "NOTE" as const }]);
    const find = debounceSearch(search, 150);

    const first = find("ki");
    const second = find("kick");
    await vi.advanceTimersByTimeAsync(150);

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("kick");
    expect(await first).toEqual(await second);
  });

  it("un errore della ricerca dà una lista vuota", async () => {
    vi.useFakeTimers();
    const find = debounceSearch(() => Promise.reject(new Error("rete")), 10);
    const result = find("x");
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toEqual([]);
  });
});

describe("NoteLinkSuggestion", () => {
  it("[[ + titolo + Invio inserisce un link alla pagina della nota", async () => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const search = vi.fn(async () => [{ id: "n42", title: "Kickoff Acme", kind: "NOTE" as const }]);
    editor = new Editor({
      element,
      extensions: [...collabExtensions({ undoRedo: true }), NoteLinkSuggestion.configure({ search })],
      content: "<p>Vedi</p>",
    });
    editor.commands.focus("end");

    // Nodo di testo, non HTML: una stringa HTML perderebbe lo spazio iniziale
    // e `[[` attaccato alla parola non apre il picker.
    editor.commands.insertContent({ type: "text", text: " [[kick" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(search).toHaveBeenCalledWith("kick");

    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(editor.getHTML()).toContain('<a target="_blank" rel="noopener noreferrer nofollow" href="/dashboard/note/n42">Kickoff Acme</a>');
    expect(editor.getText()).not.toContain("[[");
  });
});
