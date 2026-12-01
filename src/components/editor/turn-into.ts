import type { Editor } from "@tiptap/core";
import {
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListOrdered,
  Pilcrow,
  Quote,
  SquareCode,
  type LucideIcon,
} from "lucide-react";

export interface TurnIntoOption {
  id: string;
  label: string;
  icon: LucideIcon;
  isActive: (editor: Editor) => boolean;
  run: (editor: Editor) => void;
}

/**
 * Conversioni "Trasforma in…" del blocco corrente (bubble menu, e in seguito
 * menu della maniglia). `clearNodes()` prima di ogni conversione: toglie il
 * blocco da liste e citazioni, così "Testo" su una voce di lista dà davvero
 * un paragrafo e non un paragrafo ancora dentro la lista.
 */
export const TURN_INTO_OPTIONS: TurnIntoOption[] = [
  {
    id: "paragraph",
    label: "Testo",
    icon: Pilcrow,
    isActive: (e) =>
      e.isActive("paragraph") &&
      !["bulletList", "orderedList", "taskList", "blockquote"].some((type) => e.isActive(type)),
    run: (e) => e.chain().focus().clearNodes().setParagraph().run(),
  },
  ...([1, 2, 3] as const).map<TurnIntoOption>((level) => ({
    id: `heading${level}`,
    label: `Titolo ${level}`,
    icon: [Heading1, Heading2, Heading3][level - 1],
    isActive: (e) => e.isActive("heading", { level }),
    run: (e) => e.chain().focus().clearNodes().setHeading({ level }).run(),
  })),
  {
    id: "bulletList",
    label: "Lista puntata",
    icon: List,
    isActive: (e) => e.isActive("bulletList"),
    run: (e) => e.chain().focus().clearNodes().toggleBulletList().run(),
  },
  {
    id: "orderedList",
    label: "Lista numerata",
    icon: ListOrdered,
    isActive: (e) => e.isActive("orderedList"),
    run: (e) => e.chain().focus().clearNodes().toggleOrderedList().run(),
  },
  {
    id: "taskList",
    label: "Checklist",
    icon: ListChecks,
    isActive: (e) => e.isActive("taskList"),
    run: (e) => e.chain().focus().clearNodes().toggleTaskList().run(),
  },
  {
    id: "blockquote",
    label: "Citazione",
    icon: Quote,
    isActive: (e) => e.isActive("blockquote"),
    run: (e) => e.chain().focus().clearNodes().toggleBlockquote().run(),
  },
  {
    id: "codeBlock",
    label: "Blocco di codice",
    icon: SquareCode,
    isActive: (e) => e.isActive("codeBlock"),
    run: (e) => e.chain().focus().clearNodes().toggleCodeBlock().run(),
  },
];

/** L'opzione che descrive il blocco corrente (la prima attiva), per l'etichetta del menu. */
export function currentTurnInto(editor: Editor): TurnIntoOption | undefined {
  // Liste prima dei paragrafi: una voce di lista è anche un paragrafo.
  const byPriority = [...TURN_INTO_OPTIONS.slice(1), TURN_INTO_OPTIONS[0]];
  return byPriority.find((option) => option.isActive(editor));
}
