import type { Editor } from "@tiptap/core";

/**
 * Inserisce un toggle (Details) già APERTO, con il cursore nel titolo, come
 * in Notion. Con `persist: false` (vedi collabExtensions) aperto/chiuso vive
 * solo nel node view: un toggle nuovo nascerebbe chiuso, e Invio nel titolo
 * di un toggle chiuso crea un paragrafo DOPO il toggle invece di entrarci.
 * Lo si apre col suo stesso pulsante, che cambia solo lo stato locale e
 * rimette il focus nell'editor: per gli altri collaboratori resta chiuso.
 */
export function insertOpenToggle(editor: Editor) {
  if (!editor.chain().focus().setDetails().run()) return;
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name !== "details") continue;
    const dom = editor.view.nodeDOM($from.before(depth));
    if (dom instanceof HTMLElement && !dom.classList.contains("is-open")) {
      dom.querySelector<HTMLButtonElement>(":scope > button")?.click();
    }
    return;
  }
}
