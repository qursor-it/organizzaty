import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

/**
 * Azioni del menu della maniglia (⋮⋮) su un blocco di primo livello, dato il
 * nodo e la posizione che il drag handle ha comunicato. Il documento può
 * essere cambiato nel frattempo (un collaboratore scrive mentre il menu è
 * aperto): ogni azione ricontrolla che a quella posizione ci sia ancora un
 * nodo dello stesso tipo, altrimenti non fa nulla.
 */
export interface BlockTarget {
  node: PmNode;
  pos: number;
}

function current(editor: Editor, target: BlockTarget): PmNode | null {
  const node = editor.state.doc.nodeAt(target.pos);
  return node && node.type === target.node.type ? node : null;
}

/** Blocchi di testo trasformabili ("Trasforma in…"): non immagini, tabelle, divisori. */
export function canTurnInto(node: PmNode): boolean {
  return node.isTextblock || ["bulletList", "orderedList", "taskList", "blockquote"].includes(node.type.name);
}

/** Mette il cursore dentro il blocco, così i comandi "Trasforma in" agiscono su di lui. */
export function selectInside(editor: Editor, target: BlockTarget): boolean {
  if (!current(editor, target)) return false;
  const selection = TextSelection.near(editor.state.doc.resolve(target.pos + 1));
  editor.view.dispatch(editor.state.tr.setSelection(selection));
  return true;
}

export function duplicateBlock(editor: Editor, target: BlockTarget): boolean {
  const node = current(editor, target);
  if (!node) return false;
  return editor.chain().insertContentAt(target.pos + node.nodeSize, node.toJSON()).focus().run();
}

export function deleteBlock(editor: Editor, target: BlockTarget): boolean {
  const node = current(editor, target);
  if (!node) return false;
  return editor.chain().deleteRange({ from: target.pos, to: target.pos + node.nodeSize }).focus().run();
}

/**
 * "+" della maniglia: riga nuova sotto il blocco con il menu `/` già aperto.
 * Su un paragrafo vuoto non crea una riga in più: apre il menu lì.
 */
export function insertBelowWithSlash(editor: Editor, target: BlockTarget): boolean {
  const node = current(editor, target);
  if (!node) return false;
  if (node.type.name === "paragraph" && node.content.size === 0) {
    return editor.chain().focus().setTextSelection(target.pos + 1).insertContent("/").run();
  }
  const after = target.pos + node.nodeSize;
  return editor
    .chain()
    .focus()
    .insertContentAt(after, { type: "paragraph" })
    .setTextSelection(after + 1)
    .insertContent("/")
    .run();
}
