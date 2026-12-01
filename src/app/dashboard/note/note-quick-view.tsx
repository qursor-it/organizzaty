"use client";

import Link from "next/link";
import {
  Building2,
  ChevronRight,
  Clock,
  FolderInput,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData } from "@/modules/notes/note.types";
import { EVENT_SOLID_CLASS, eventTone } from "../calendario/event-tone";
import { noteHref, useNoteActions } from "./note-card-menu";
import { CanvasThumb } from "./note-canvas-thumb";
import { SheetThumb } from "./note-sheet-thumb";
import { contentPreview, NOTE_COLOR_OPTIONS } from "./note-utils";

/** Riga informativa statica (icona + testo), non interattiva — sola lettura. */
function InfoRow({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-sm">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </div>
  );
}

/** Riga informativa che è anche un'azione (apre un modale): stesso layout di
 * `InfoRow`, ma bottone a tutta larghezza con sfondo hover/focus e un
 * indicatore di affordance a destra. */
function ActionRow({
  icon: Icon,
  label,
  onClick,
  children,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="group/row -mx-1.5 flex items-center gap-2.5 rounded-md px-1.5 py-1 text-left text-sm transition-colors outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
      />
    </button>
  );
}

/**
 * Anteprima rapida di una nota (solo desktop — su mobile il tap naviga
 * direttamente all'editor, v. note-board.tsx): popover ancorato alla card
 * cliccata. Le azioni un tempo dietro il kebab (rinomina, sposta, fissa,
 * colore, visibilità, elimina) sono qui inline — righe cliccabili per le
 * azioni che aprono un modale (sposta, visibilità), controlli diretti per
 * pin/colore/rinomina/elimina — invece che dietro un secondo menu impilato
 * sul popover già aperto. Stessi handler/dialog della card (kebab in
 * board/lista) via `useNoteActions`.
 */
export function NoteQuickView({
  note,
  anchorEl,
  open,
  onOpenChange,
  clientName,
  canEdit,
  isAuthor,
  users,
  folders,
  onDeleted,
}: {
  note: NoteData | null;
  anchorEl: HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientName?: string;
  canEdit: boolean;
  isAuthor: boolean;
  users: { id: string; name: string }[];
  folders: NoteFolderData[];
  /** Chiamato subito dopo una cancellazione riuscita avviata da qui (azioni
   * della quick-view stessa): il chiamante chiude senza aspettare il
   * round-trip di router.refresh(). */
  onDeleted?: () => void;
}) {
  return note && anchorEl ? (
    <NoteQuickViewContent
      note={note}
      anchorEl={anchorEl}
      open={open}
      onOpenChange={onOpenChange}
      clientName={clientName}
      canEdit={canEdit}
      isAuthor={isAuthor}
      users={users}
      folders={folders}
      onDeleted={onDeleted}
    />
  ) : null;
}

function NoteQuickViewContent({
  note,
  anchorEl,
  open,
  onOpenChange,
  clientName,
  canEdit,
  isAuthor,
  users,
  folders,
  onDeleted,
}: {
  note: NoteData;
  anchorEl: HTMLElement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientName?: string;
  canEdit: boolean;
  isAuthor: boolean;
  users: { id: string; name: string }[];
  folders: NoteFolderData[];
  onDeleted?: () => void;
}) {
  const {
    pending,
    displayPinned,
    displayColor,
    copyLink,
    duplicate,
    togglePinned,
    pickColor,
    openRename,
    openMove,
    openVisibility,
    openDelete,
    modals,
  } = useNoteActions(note, { users, folders, onDeleted });

  const accentClass = EVENT_SOLID_CLASS[eventTone(note.clientId)];
  const sharedCount = note.allowedViewerIds.length;
  const sharingLabel = note.isPublic
    ? "Condivisa con il team"
    : sharedCount > 0
      ? `Privata · condivisa con ${sharedCount}`
      : "Privata";
  const folderName = note.folderId
    ? (folders.find((f) => f.id === note.folderId)?.name ?? "Cartella")
    : null;

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal={false}>
      <PopoverAnchor virtualRef={{ current: anchorEl }} />
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        className="w-[340px] overflow-hidden rounded-lg p-0"
        // Radix rileva un pointerdown "fuori" (quindi anche il click su
        // un'altra card) e ne DIFFERISCE la dismissal al click successivo
        // (v. `deferPointerDownOutside` in @radix-ui/react-dismissable-layer,
        // pensato per lasciare a codice terzo la possibilità di annullarla).
        // Nel frattempo il pointerup del nostro stesso handler ha già aperto
        // la quick-view della nuova card (v. onCardPointerDown in
        // note-board.tsx): senza questo guard, la dismissal differita
        // arriverebbe DOPO e richiuderebbe quella appena aperta, obbligando a
        // un secondo click. Se il target è un'altra card lasciamo che sia il
        // board a decidere (switch diretto) e blocchiamo la dismissal di
        // Radix; un click davvero "fuori" (niente card) chiude normalmente.
        onPointerDownOutside={(event) => {
          const target = event.target as Element | null;
          if (target?.closest("[data-note-id]")) event.preventDefault();
        }}
      >
        <div className={cn("h-1", accentClass)} />

        <div className="flex items-start justify-between gap-2 px-4 pt-3.5">
          <h3 className="min-w-0 truncate text-base font-semibold tracking-tight">
            {note.title || "Nota senza titolo"}
          </h3>
          {canEdit ? (
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label="Rinomina nota"
                title="Rinomina"
                onClick={openRename}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn("text-muted-foreground", displayPinned && "text-foreground")}
                aria-label={displayPinned ? "Rilascia nota" : "Fissa nota"}
                aria-pressed={displayPinned}
                title={displayPinned ? "Rilascia" : "Fissa"}
                disabled={pending}
                onClick={togglePinned}
              >
                {displayPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-[9px] px-4 pt-2.5 pb-3">
          {note.clientId ? (
            <InfoRow icon={Building2}>
              <span className="flex items-center gap-1.5">
                <span className={cn("size-1.5 shrink-0 rounded-full", accentClass)} />
                {clientName ?? "Cliente"}
              </span>
            </InfoRow>
          ) : null}

          {canEdit ? (
            <ActionRow icon={FolderInput} label="Sposta in un'altra cartella" onClick={openMove}>
              {folderName ?? "Nessuna cartella"}
            </ActionRow>
          ) : folderName ? (
            <InfoRow icon={FolderInput}>{folderName}</InfoRow>
          ) : null}

          {isAuthor ? (
            <ActionRow icon={Users} label="Cambia chi può vedere questa nota" onClick={openVisibility}>
              {sharingLabel}
            </ActionRow>
          ) : (
            <InfoRow icon={Users}>{sharingLabel}</InfoRow>
          )}

          <InfoRow icon={Clock}>
            Aggiornata {formatRome(new Date(note.updatedAt), { day: "2-digit", month: "short" })} · creata
            il {formatRome(new Date(note.createdAt), { day: "2-digit", month: "short", year: "numeric" })}
          </InfoRow>

          {canEdit ? (
            <div className="flex items-center gap-2.5 text-sm">
              <Palette className="size-3.5 shrink-0 text-muted-foreground" />
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Colore nota">
                <button
                  type="button"
                  role="radio"
                  aria-checked={displayColor === null}
                  aria-label="Nessun colore"
                  title="Nessuno"
                  disabled={pending}
                  onClick={() => pickColor(null)}
                  className={cn(
                    "size-5 shrink-0 rounded-full border border-dashed border-muted-foreground/40 transition-transform hover:scale-110",
                    displayColor === null && "ring-2 ring-ring ring-offset-1 ring-offset-popover",
                  )}
                />
                {NOTE_COLOR_OPTIONS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    role="radio"
                    aria-checked={displayColor === c.value}
                    aria-label={c.label}
                    title={c.label}
                    disabled={pending}
                    onClick={() => pickColor(c.value)}
                    className={cn(
                      "size-5 shrink-0 rounded-full transition-transform hover:scale-110",
                      c.dotClass,
                      displayColor === c.value &&
                        "ring-2 ring-ring ring-offset-1 ring-offset-popover",
                    )}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {note.type === "TEXT" ? (
            <div className="rounded-md bg-muted p-2.5 text-sm text-muted-foreground">
              <p className="line-clamp-3">{contentPreview(note.content, 220)}</p>
            </div>
          ) : note.type === "SHEET" ? (
            <SheetThumb content={note.content} className="h-32" />
          ) : (
            <CanvasThumb content={note.content} className="h-32" />
          )}
        </div>

        <div className="flex items-center gap-2 border-t px-4 py-2.5">
          {canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-destructive"
              aria-label="Elimina nota"
              title="Elimina"
              onClick={openDelete}
            >
              <Trash2 className="size-3.5" />
            </Button>
          ) : null}
          <div className="flex-1" />
          <Button type="button" variant="ghost" size="sm" className="h-8 text-sm" onClick={copyLink}>
            Copia link
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-sm"
            onClick={duplicate}
            disabled={pending}
          >
            Duplica
          </Button>
          <Button type="button" size="sm" className="h-8 text-sm" asChild>
            <Link href={noteHref(note.id)}>Apri</Link>
          </Button>
        </div>

        {modals}
      </PopoverContent>
    </Popover>
  );
}
