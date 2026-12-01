import { mergeAttributes, Node } from "@tiptap/core";

export const CALLOUT_VARIANTS = ["info", "warning", "success"] as const;
export type CalloutVariant = (typeof CALLOUT_VARIANTS)[number];

function normalizeVariant(value: string | null | undefined): CalloutVariant {
  return CALLOUT_VARIANTS.includes(value as CalloutVariant) ? (value as CalloutVariant) : "info";
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Avvolge il blocco in un callout; dentro un callout ne cambia solo la variante. */
      setCallout: (variant?: CalloutVariant) => ReturnType;
      /** Toglie il callout se il cursore è dentro, altrimenti lo crea. */
      toggleCallout: (variant?: CalloutVariant) => ReturnType;
    };
  }
}

/**
 * Callout: riquadro evidenziato con icona, in tre varianti.
 * HTML: `<div data-type="callout" data-variant="info">…paragrafi…</div>`.
 *
 * Solo paragrafi dentro (niente titoli o liste): tiene semplice il blocco e
 * l'HTML prevedibile per allowlist, anteprima e PDF. L'icona la disegna il
 * CSS, non c'è markup in più. Una variante sconosciuta (HTML scritto da
 * fuori) torna "info".
 *
 * Nello schema condiviso (collabExtensions): nessun import da DOM o React,
 * gira anche nel sidecar.
 */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "paragraph+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info" satisfies CalloutVariant,
        parseHTML: (element) => normalizeVariant(element.getAttribute("data-variant")),
        renderHTML: (attributes) => ({ "data-variant": normalizeVariant(attributes.variant) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout" }), 0];
  },

  addCommands() {
    return {
      setCallout:
        (variant = "info") =>
        ({ editor, commands }) =>
          editor.isActive(this.name)
            ? commands.updateAttributes(this.name, { variant })
            : commands.wrapIn(this.name, { variant }),
      toggleCallout:
        (variant = "info") =>
        ({ editor, commands }) =>
          editor.isActive(this.name) ? commands.lift(this.name) : commands.wrapIn(this.name, { variant }),
    };
  },
});
