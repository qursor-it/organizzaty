import type { Editor } from "@tiptap/core";
import {
  CircleCheck,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Info,
  List,
  ListChecks,
  ListCollapse,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  SquareCode,
  Table,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { insertOpenToggle } from "./details-commands";
import { uploadImageFromPicker, type ImageUploadConfig } from "./image-upload-plugin";
import { normalizeForSearch } from "./suggestion-popup";

export type SlashGroup = "Testo" | "Liste" | "Blocchi" | "Media";

export interface SlashContext {
  /** Config di upload dell'editor: senza, la voce Immagine non compare. */
  imageUpload?: ImageUploadConfig;
}

export interface SlashItem {
  id: string;
  title: string;
  hint?: string;
  group: SlashGroup;
  /** Alias di ricerca, italiano e inglese ("titolo", "heading", "h1"). */
  keywords: string[];
  icon: LucideIcon;
  run: (editor: Editor, ctx: SlashContext) => void;
  available?: (ctx: SlashContext) => boolean;
}

/**
 * Voci del menu `/`. Gli stessi comandi della toolbar (editor-toolbar.tsx):
 * il menu è una scorciatoia, non introduce blocchi che la toolbar non abbia.
 * `run` riceve l'editor con il testo `/query` già rimosso.
 */
export const SLASH_ITEMS: SlashItem[] = [
  {
    id: "paragraph",
    title: "Testo",
    hint: "Paragrafo semplice",
    group: "Testo",
    keywords: ["testo", "paragrafo", "text", "paragraph"],
    icon: Pilcrow,
    run: (e) => e.chain().focus().setParagraph().run(),
  },
  ...([1, 2, 3] as const).map<SlashItem>((level) => ({
    id: `heading${level}`,
    title: `Titolo ${level}`,
    group: "Testo",
    keywords: ["titolo", "intestazione", "heading", `h${level}`],
    icon: [Heading1, Heading2, Heading3][level - 1],
    run: (e) => e.chain().focus().setHeading({ level }).run(),
  })),
  {
    id: "bulletList",
    title: "Lista puntata",
    group: "Liste",
    keywords: ["lista", "elenco", "puntata", "bullet", "list", "ul"],
    icon: List,
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    id: "orderedList",
    title: "Lista numerata",
    group: "Liste",
    keywords: ["lista", "elenco", "numerata", "numbered", "ordered", "ol"],
    icon: ListOrdered,
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "taskList",
    title: "Checklist",
    hint: "Voci da spuntare",
    group: "Liste",
    keywords: ["checklist", "caselle", "da fare", "todo", "task", "spunta"],
    icon: ListChecks,
    run: (e) => e.chain().focus().toggleTaskList().run(),
  },
  {
    id: "blockquote",
    title: "Citazione",
    group: "Blocchi",
    keywords: ["citazione", "quote", "blockquote"],
    icon: Quote,
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "details",
    title: "Toggle",
    hint: "Titolo che apre e chiude un contenuto",
    group: "Blocchi",
    keywords: ["toggle", "espandi", "comprimi", "dettagli", "details", "collapse"],
    icon: ListCollapse,
    run: (e) => insertOpenToggle(e),
  },
  ...(
    [
      ["info", "Callout informativo", Info, ["info", "nota"]],
      ["warning", "Callout di attenzione", TriangleAlert, ["attenzione", "avviso", "warning"]],
      ["success", "Callout positivo", CircleCheck, ["ok", "fatto", "successo", "success"]],
    ] as const
  ).map<SlashItem>(([variant, title, icon, keywords]) => ({
    id: `callout-${variant}`,
    title,
    group: "Blocchi",
    keywords: ["callout", "riquadro", "evidenzia", ...keywords],
    icon,
    run: (e) => e.chain().focus().setCallout(variant).run(),
  })),
  {
    id: "codeBlock",
    title: "Blocco di codice",
    group: "Blocchi",
    keywords: ["codice", "code", "snippet"],
    icon: SquareCode,
    run: (e) => e.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "divider",
    title: "Divisore",
    hint: "Riga orizzontale",
    group: "Blocchi",
    keywords: ["divisore", "separatore", "riga", "divider", "hr"],
    icon: Minus,
    run: (e) => e.chain().focus().setHorizontalRule().run(),
  },
  {
    id: "table",
    title: "Tabella",
    hint: "3 × 3 con intestazione",
    group: "Blocchi",
    keywords: ["tabella", "griglia", "table"],
    icon: Table,
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "image",
    title: "Immagine",
    hint: "Carica un file",
    group: "Media",
    keywords: ["immagine", "foto", "image", "picture"],
    icon: ImagePlus,
    available: (ctx) => Boolean(ctx.imageUpload),
    run: (e, ctx) => {
      if (ctx.imageUpload) void uploadImageFromPicker(e, ctx.imageUpload);
    },
  },
];

/**
 * Voci che corrispondono alla query digitata dopo `/`. Prima chi ha una
 * parola del titolo o un alias che INIZIA con la query, poi chi la contiene
 * come sottostringa; a parità resta l'ordine del catalogo (quindi i gruppi).
 */
export function filterSlashItems(
  items: SlashItem[],
  query: string,
  ctx: SlashContext,
): SlashItem[] {
  const available = items.filter((item) => item.available?.(ctx) ?? true);
  const q = normalizeForSearch(query.trim());
  if (!q) return available;

  const prefix: SlashItem[] = [];
  const substring: SlashItem[] = [];
  for (const item of available) {
    const words = [...normalizeForSearch(item.title).split(/\s+/), ...item.keywords.map(normalizeForSearch)];
    if (words.some((word) => word.startsWith(q))) prefix.push(item);
    else if (words.some((word) => word.includes(q))) substring.push(item);
  }
  return [...prefix, ...substring];
}
