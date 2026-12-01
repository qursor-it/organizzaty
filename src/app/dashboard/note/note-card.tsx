"use client";

import { displayUserName } from "@/lib/user-name";
import { FileText, Lock, PenTool, Pin, Table2 } from "lucide-react";
import { PresenceAvatars } from "@/components/editor/presence-avatars";
import { NOTE_DOC_ENTITY, buildDocName } from "@/lib/collab/registry";
import { formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData } from "@/modules/notes/note.types";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { CanvasThumb } from "./note-canvas-thumb";
import { SheetThumb } from "./note-sheet-thumb";
import { NoteCardMenu } from "./note-card-menu";
import { contentPreview, noteColorBgClass } from "./note-utils";

export type NoteCardView = "grid" | "list";

export interface NoteCardProps {
  note: NoteData;
  view: NoteCardView;
  authorName?: string;
  clientName?: string;
  /** Nota modificabile dall'attore corrente (v. `canEditNote`): abilita rinomina/sposta/pin/colore/elimina nel kebab. */
  canEdit: boolean;
  /** Solo l'autore può cambiarne la visibilità. */
  isAuthor: boolean;
  users: { id: string; name: string }[];
  folders: NoteFolderData[];
  dragging?: boolean;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

/** Titolo con lucchetto (privata) / icona Canvas — condiviso tra grid e list. */
function NoteTitle({ note, className }: { note: NoteData; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 font-medium leading-snug", className)}>
      {!note.isPublic ? (
        <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Nota privata" />
      ) : null}
      {note.type === "CANVAS" ? (
        <PenTool className="size-3 shrink-0 text-muted-foreground" aria-label="Canvas" />
      ) : note.type === "SHEET" ? (
        <Table2 className="size-3 shrink-0 text-muted-foreground" aria-label="Foglio" />
      ) : null}
      <span className="truncate">{note.title || "Nota senza titolo"}</span>
    </span>
  );
}

function ClientBadge({ clientId, clientName }: { clientId: string; clientName: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      <span className={cn("size-1.5 shrink-0 rounded-full", EVENT_SOLID_CLASS[eventTone(clientId)])} />
      <span className="truncate">{clientName}</span>
    </span>
  );
}

/**
 * Card nota unificata (board a griglia + tab note del cliente, Fase 3): titolo,
 * estratto/anteprima, footer autore · cliente · presenza + data di
 * aggiornamento. Tinta di sfondo soft se `note.color` è impostato. Il click è
 * gestito dal chiamante via `onPointerDown` (apre la quick-view su desktop,
 * naviga all'editor su mobile — v. note-board.tsx) così da poter condividere
 * la stessa logica con il riordino manuale.
 */
export function NoteCard({
  note,
  view,
  authorName,
  clientName,
  canEdit,
  isAuthor,
  users,
  folders,
  dragging = false,
  onPointerDown,
}: NoteCardProps) {
  const updated = formatRome(new Date(note.updatedAt), { day: "2-digit", month: "short" });
  const colorClass = noteColorBgClass(note.color);
  const docName = buildDocName(NOTE_DOC_ENTITY[note.type], note.id);

  if (view === "list") {
    return (
      <div
        data-note-id={note.id}
        role="button"
        tabIndex={0}
        onPointerDown={onPointerDown}
        className={cn(
          "group flex cursor-pointer touch-pan-y select-none items-center gap-3 rounded-lg border bg-card p-2.5 transition-colors hover:border-foreground/20",
          colorClass,
          dragging && "opacity-40",
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          {note.type === "CANVAS" ? (
            <PenTool className="size-4" />
          ) : note.type === "SHEET" ? (
            <Table2 className="size-4" />
          ) : (
            <FileText className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <NoteTitle note={note} />
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {note.clientId && clientName ? (
              <ClientBadge clientId={note.clientId} clientName={clientName} />
            ) : null}
            <span className="tabular-nums">{updated}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {note.pinned ? <Pin className="size-3.5 text-muted-foreground" aria-label="Fissata" /> : null}
          <PresenceAvatars docName={docName} max={2} />
          <NoteCardMenu
            note={note}
            canEdit={canEdit}
            isAuthor={isAuthor}
            users={users}
            folders={folders}
            triggerClassName="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      data-note-id={note.id}
      role="button"
      tabIndex={0}
      onPointerDown={onPointerDown}
      className={cn(
        "group relative flex cursor-pointer touch-pan-y select-none flex-col gap-2 rounded-lg border bg-card p-3 transition-colors hover:border-foreground/20",
        colorClass,
        dragging && "opacity-40",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <NoteTitle note={note} className="text-sm" />
        <div className="flex shrink-0 items-center gap-0.5">
          {note.pinned ? <Pin className="size-3.5 text-muted-foreground" aria-label="Fissata" /> : null}
          <NoteCardMenu
            note={note}
            canEdit={canEdit}
            isAuthor={isAuthor}
            users={users}
            folders={folders}
            triggerClassName="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
          />
        </div>
      </div>

      {note.type === "CANVAS" ? (
        <CanvasThumb content={note.content} className="h-24" />
      ) : note.type === "SHEET" ? (
        <SheetThumb content={note.content} className="h-24" />
      ) : (
        <p className="line-clamp-3 text-xs text-muted-foreground">
          {contentPreview(note.content, 160)}
        </p>
      )}

      <div className="mt-auto flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">{note.authorId ? displayUserName(authorName) : "—"}</span>
          {note.clientId && clientName ? (
            <ClientBadge clientId={note.clientId} clientName={clientName} />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <PresenceAvatars docName={docName} max={2} />
          <span className="tabular-nums">{updated}</span>
        </div>
      </div>
    </div>
  );
}
