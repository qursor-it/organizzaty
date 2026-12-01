/**
 * Varianti Tailwind per lo stile del nodo mention (`span[data-type=mention]`),
 * condivise tra l'editor (CommentEditor) e la sola lettura (RichContent) —
 * fonte unica così i due non divergono col tempo. File separato (nessun
 * import di React/Tiptap) apposta: RichContent è nel percorso di rendering
 * di praticamente ogni pagina (note, task, progetti, clienti, ...) e non deve
 * trascinarsi dietro `@tiptap/suggestion`/`react-dom/client` solo per una
 * stringa di classi — quella roba resta isolata in mention-suggestion.tsx,
 * caricato solo da chi monta davvero un editor con la suggestion.
 *
 * L'HTML persistito non porta mai classi (solo data-*, vedi
 * sanitize-config.ts): lo stile si applica sempre dal wrapper, mai dal
 * markup salvato.
 */
export const MENTION_SPAN_CLASSES =
  "[&_span[data-type=mention]]:rounded [&_span[data-type=mention]]:bg-primary/10 [&_span[data-type=mention]]:px-1 [&_span[data-type=mention]]:py-0.5 [&_span[data-type=mention]]:font-medium [&_span[data-type=mention]]:text-primary";
