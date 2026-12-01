import type { NoteColor } from "@/modules/notes/note.types";

/**
 * Predicato "posso modificare questa nota" lato CLIENT — mirror di
 * `canEditNote` in `src/modules/notes/note.permissions.ts`, duplicato qui
 * apposta: quel modulo importa `@/lib/permissions`, che con `Role` (valore, non
 * solo tipo) porta con sé il client Prisma generato — non sicuro da importare
 * in un componente client (niente Prisma nei componenti React, v. CLAUDE.md).
 * Tenerlo in sync con note.permissions.ts se la regola di dominio cambia.
 */
export function canEditNoteClient(
  note: { authorId: string; allowedViewerIds: string[]; isPublic: boolean },
  actorId: string,
  isPrivileged: boolean,
): boolean {
  return (
    note.authorId === actorId ||
    note.allowedViewerIds.includes(actorId) ||
    (note.isPublic && isPrivileged)
  );
}

/**
 * Link condivisibile della nota (rotta dell'editor a tutto schermo, Fase 3).
 * Vive qui (non in note-card-menu.tsx, che è "use client") così i componenti
 * SERVER (recent-notes-card.tsx, task-notes-panel.tsx lato server, ecc.)
 * possono costruirlo senza attraversare il confine client — note-card-menu.tsx
 * lo ri-esporta per i chiamanti client esistenti.
 */
export function noteHref(id: string): string {
  return `/dashboard/note/${id}`;
}

/** Anteprima testuale del contenuto (le note possono essere HTML o markdown). */
export function contentPreview(content: string, maxLength = 200): string {
  const text = content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/**
 * Tinte disponibili per le card nota (kebab → Colore), stesso ordine mostrato
 * nel menu. Whitelist front-end: la validazione "vera" resta `noteColorSchema`
 * (Zod, lato server) — qui solo etichette/classi per il rendering.
 */
export const NOTE_COLOR_OPTIONS: { value: NoteColor; label: string; dotClass: string }[] = [
  { value: "amber", label: "Ambra", dotClass: "bg-amber-500" },
  { value: "blue", label: "Blu", dotClass: "bg-blue-500" },
  { value: "emerald", label: "Verde", dotClass: "bg-emerald-500" },
  { value: "violet", label: "Viola", dotClass: "bg-violet-500" },
  { value: "rose", label: "Rosa", dotClass: "bg-rose-500" },
];

/** Tinta di sfondo soft della card quando `Note.color` è valorizzato. */
export const NOTE_COLOR_BG_CLASS: Record<NoteColor, string> = {
  amber: "bg-amber-500/8 dark:bg-amber-500/15",
  blue: "bg-blue-500/8 dark:bg-blue-500/15",
  emerald: "bg-emerald-500/8 dark:bg-emerald-500/15",
  violet: "bg-violet-500/8 dark:bg-violet-500/15",
  rose: "bg-rose-500/8 dark:bg-rose-500/15",
};

/** `color` è la colonna libera (`string | null`): qui si restringe alla whitelist nota. */
export function noteColorBgClass(color: string | null): string | undefined {
  return color && color in NOTE_COLOR_BG_CLASS
    ? NOTE_COLOR_BG_CLASS[color as NoteColor]
    : undefined;
}
