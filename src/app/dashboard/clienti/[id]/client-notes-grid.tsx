"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { PresenceProvider } from "@/components/editor/presence-provider";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData } from "@/modules/notes/note.types";
import { NoteCard } from "@/app/dashboard/note/note-card";
import { canEditNoteClient, noteHref } from "@/app/dashboard/note/note-utils";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/** Soglia (px) sotto cui un pointerdown→pointerup conta come "click" e non
 * come uno scroll/drag accidentale — stessa soglia di note-board.tsx. */
const CLICK_THRESHOLD_PX = 6;

/**
 * Griglia di note della tab "Note" della scheda cliente (Fase 3): stessa card
 * unificata della board (note-card.tsx), qui in sola navigazione — click apre
 * l'editor a tutto schermo sulla rotta dedicata, senza quick-view (che nella
 * board serve a non lasciare la board stessa, qui la scheda cliente resta
 * comunque un'altra pagina indipendentemente).
 */
export function ClientNotesGrid({
  notes,
  actorId,
  isPrivileged,
  userNames,
  users,
  folders,
  trailing,
  view = "grid",
}: {
  notes: NoteData[];
  actorId: string;
  isPrivileged: boolean;
  userNames: Record<string, string>;
  users: { id: string; name: string }[];
  folders: NoteFolderData[];
  /** Cella extra in coda alla griglia (la tile «Nuova nota» della scheda
   * cliente). Senza, la griglia resta quella di sola lettura della pagina
   * progetto. */
  trailing?: ReactNode;
  /** Come nella board note: su telefono la variante lista è molto più densa
   * delle tile (che sono alte e in colonna singola). Default `grid`, così la
   * pagina progetto resta com'è. */
  view?: "grid" | "list";
}) {
  const router = useRouter();

  function canEditNote(n: NoteData): boolean {
    return canEditNoteClient(n, actorId, isPrivileged);
  }

  function handlePointerDown(noteId: string) {
    return (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      function handleUp(ev: PointerEvent) {
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (dist <= CLICK_THRESHOLD_PX) router.push(noteHref(noteId));
      }
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    };
  }

  if (notes.length === 0 && !trailing) {
    return <EmptyState title="Nessuna nota" />;
  }

  return (
    <PresenceProvider>
      <div
        className={
          view === "list"
            ? "space-y-2"
            : "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
        }
      >
        {notes.map((n) => (
          <NoteCard
            key={n.id}
            note={n}
            view={view}
            authorName={userNames[n.authorId]}
            canEdit={canEditNote(n)}
            isAuthor={n.authorId === actorId}
            users={users}
            folders={folders}
            onPointerDown={handlePointerDown(n.id)}
          />
        ))}
        {trailing}
      </div>
    </PresenceProvider>
  );
}
