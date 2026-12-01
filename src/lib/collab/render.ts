import * as Y from "yjs";
import { getSchema } from "@tiptap/core";
// Entry "server" di @tiptap/html: usa un DOM virtuale (zeed-dom) e funziona in
// Node puro. L'entry di default ("@tiptap/html") richiede un DOM browser e in
// Node lancia "generateJSON can only be used in a browser environment" — questo
// modulo gira SOLO nel sidecar Node (render dello snapshot / seed), mai nel
// bundle client, quindi importiamo direttamente la variante server.
import { generateHTML, generateJSON } from "@tiptap/html/server";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "y-prosemirror";
import { collabExtensions } from "./extensions";
import { markdownToHtml } from "./markdown";

/**
 * Nome del campo XmlFragment condiviso tra client e server per il contenuto
 * del documento. DEVE combaciare con il `field` (default `"default"`) usato
 * dall'estensione client `Collaboration.configure({ document, field })` —
 * se il client non passa `field` esplicitamente, TipTap usa "default", quindi
 * lasciamo il default anche qui. Framework-free: nessun import da `@/lib/db`
 * o da Next — questo modulo gira anche nel sidecar Node (Fase 1).
 */
const XML_FRAGMENT_NAME = "default";

/**
 * Proietta lo stato Yjs autoritativo di un documento collaborativo nell'HTML
 * che finisce sulla colonna origine (Note.content, ecc.). Usata dal sidecar
 * per il debounced write-back e per il caricamento iniziale del documento.
 */
export function ydocToHtml(ydoc: Y.Doc): string {
  const json = yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment(XML_FRAGMENT_NAME));
  return generateHTML(json, collabExtensions());
}

/**
 * Converte il markdown salvato sulla colonna origine in JSON ProseMirror,
 * passando dall'HTML canonico di markdownToHtml (heading, liste, enfasi,
 * link, code block: fedele allo schema collaborativo, non più un paragrafo
 * piatto per blocco). Chiude il TODO della Fase 0.
 */
function markdownToProsemirrorJSON(markdown: string): Record<string, unknown> {
  return generateJSON(markdownToHtml(markdown), collabExtensions());
}

/**
 * Inizializza (seed) un Y.Doc nuovo a partire dal contenuto già salvato sulla
 * colonna origine (HTML o markdown, stessa euristica di notes-list.tsx:
 * `content.trimStart().startsWith("<")`). Usata dall'`onLoadDocument` del
 * sidecar quando un documento collaborativo non ha ancora uno stato Yjs
 * salvato in `CollabDoc` (prima apertura dell'editor realtime su quel campo).
 *
 * Va chiamata una sola volta su un Y.Doc "vuoto": non è pensata per
 * re-idratare un documento su cui è già in corso collaborazione (si perderebbe
 * la storia CRDT) — vedi doc di `prosemirrorJSONToYXmlFragment` in y-prosemirror.
 */
export function seedYDocFromContent(ydoc: Y.Doc, content: string): void {
  const schema = getSchema(collabExtensions());
  const isHtml = content.trimStart().startsWith("<");
  const json = isHtml ? generateJSON(content, collabExtensions()) : markdownToProsemirrorJSON(content);
  const fragment = ydoc.getXmlFragment(XML_FRAGMENT_NAME);
  prosemirrorJSONToYXmlFragment(schema, json, fragment);
}
