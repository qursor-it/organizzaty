import type { Editor } from "@tiptap/core";

/**
 * Link sul testo selezionato (toolbar e bubble menu): se c'è già lo toglie,
 * altrimenti chiede l'URL. URL vuoto = togli il link, Annulla = non fare nulla.
 */
export function toggleLinkWithPrompt(editor: Editor) {
  if (editor.isActive("link")) {
    editor.chain().focus().unsetLink().run();
    return;
  }
  const url = window.prompt("URL del link:");
  if (url === null) return; // annullato
  const trimmed = url.trim();
  if (!trimmed) {
    editor.chain().focus().unsetLink().run();
    return;
  }
  editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run();
}
