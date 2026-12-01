import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Ctrl/Cmd+click su un link dentro l'editor lo apre in una nuova scheda. Il
 * click semplice resta "solo posiziona il cursore" (v. `link: { openOnClick:
 * false }` in collabExtensions): dentro un editor l'utente sta scrivendo, non
 * navigando, quindi il click va riservato all'editing e l'apertura del link a
 * un modificatore esplicito — stessa convenzione di Notion/Google Docs.
 *
 * Puramente client (un `Plugin` ProseMirror con `handleClick`, niente
 * nodo/mark): non va in `collabExtensions` (v. doc comment lì), che è
 * condivisa anche col renderer server-side del sidecar — stesso principio di
 * Placeholder/Collaboration in collab-editor.tsx. Va aggiunta all'array
 * `extensions` di ogni editor Tiptap montato in un browser che debba avere
 * questo comportamento.
 */
export const CtrlClickLink = Extension.create({
  name: "ctrlClickLink",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("ctrlClickLink"),
        props: {
          handleClick(view, _pos, event) {
            // In sola lettura il nodo <a> non è dentro un contentEditable:
            // il click semplice del browser naviga già da solo, niente da
            // intercettare (altrimenti apriremmo la scheda due volte).
            if (!view.editable) return false;
            if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
            const link = (event.target as HTMLElement | null)?.closest("a[href]");
            if (!link || !view.dom.contains(link)) return false;
            const href = link.getAttribute("href");
            if (!href) return false;
            window.open(href, "_blank", "noopener,noreferrer");
            return true;
          },
        },
      }),
    ];
  },
});
