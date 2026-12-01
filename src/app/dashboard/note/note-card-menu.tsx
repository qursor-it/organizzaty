"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Copy,
  Eye,
  FolderInput,
  Link2,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  PinOff,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData } from "@/modules/notes/note.types";
import { cn } from "@/lib/utils";
import {
  deleteNoteAction,
  duplicateNoteAction,
  moveNoteToFolderAction,
  renameNoteAction,
  setNoteColorAction,
  setNotePinnedAction,
  setNoteVisibilityAction,
  type NoteState,
} from "./actions";
import { buildFolderTree, flattenFolderTree } from "./note-folder-tree";
import { NOTE_COLOR_OPTIONS, noteHref } from "./note-utils";
import { VisibilityPicker } from "./visibility-picker";

/** Ri-esportato per i chiamanti client esistenti (v. doc comment in note-utils.ts). */
export { noteHref };

/**
 * Handler + modali delle azioni nota (rinomina, sposta, pin, colore,
 * visibilità, elimina, copia link, duplica), condivisi tra il kebab della card
 * (`NoteCardMenu`) e la quick-view (`note-quick-view.tsx`), che le espone
 * inline invece che dietro un menu — un'unica implementazione delle mutation
 * e dei dialog, due presentazioni diverse.
 *
 * Pin e colore mantengono anche uno stato ottimistico locale: nella quick-view
 * sono controlli persistenti (toggle/swatch sempre visibili, non una voce di
 * menu che si richiude), quindi senza un riflesso immediato il click
 * sembrerebbe non aver avuto effetto durante il round-trip di
 * `router.refresh()`.
 */
export function useNoteActions(
  note: NoteData,
  {
    users,
    folders,
    onDeleted,
    openDuplicate = false,
  }: {
    users: { id: string; name: string }[];
    folders: NoteFolderData[];
    /** Chiamato subito dopo una cancellazione riuscita, prima del round-trip di
     * router.refresh() — usato dalla quick-view per chiudersi immediatamente
     * invece di restare aperta e stale (v. note-quick-view.tsx). */
    onDeleted?: () => void;
    /** Dopo "Duplica" apre subito la copia (pagina della nota) invece di
     * restare dove si è e offrire "Apri" nel toast (board, quick-view). */
    openDuplicate?: boolean;
  },
) {
  const router = useRouter();
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [visOpen, setVisOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  const [displayPinned, setDisplayPinned] = useState(note.pinned);
  useEffect(() => setDisplayPinned(note.pinned), [note.id, note.pinned]);
  const [displayColor, setDisplayColor] = useState(note.color);
  useEffect(() => setDisplayColor(note.color), [note.id, note.color]);

  function copyLink() {
    const url = `${window.location.origin}${noteHref(note.id)}`;
    void navigator.clipboard.writeText(url);
    toast.success("Link copiato");
  }

  function duplicate() {
    startTransition(async () => {
      const res = await duplicateNoteAction(note.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (openDuplicate) {
        router.push(noteHref(res.id));
        return;
      }
      toast.success("Copia creata", {
        action: { label: "Apri", onClick: () => router.push(noteHref(res.id)) },
      });
      router.refresh();
    });
  }

  function togglePinned() {
    const next = !displayPinned;
    setDisplayPinned(next);
    startTransition(async () => {
      const res = await setNotePinnedAction(note.id, next);
      if (!res.ok) {
        setDisplayPinned(!next);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  function pickColor(value: string | null) {
    const prev = displayColor;
    setDisplayColor(value);
    startTransition(async () => {
      const res = await setNoteColorAction(note.id, value);
      if (!res.ok) {
        setDisplayColor(prev);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  const modals = (
    <>
      {/* Rinomina */}
      <RenameNoteModal
        note={note}
        open={renameOpen}
        onOpenChange={setRenameOpen}
        onDone={() => router.refresh()}
      />

      {/* Sposta in cartella… */}
      <MoveNoteModal
        note={note}
        folders={folders}
        open={moveOpen}
        onOpenChange={setMoveOpen}
        onDone={() => router.refresh()}
      />

      {/* Visibilità: il VisibilityPicker salva da sé ad ogni cambio, niente submit. */}
      <ResponsiveModal
        open={visOpen}
        onOpenChange={setVisOpen}
        title="Visibilità nota"
        description={`Chi può vedere «${note.title || "questa nota"}».`}
        className="sm:max-w-sm"
        footer={undefined}
      >
        <VisibilityPicker
          value={{ isPublic: note.isPublic, allowedViewerIds: note.allowedViewerIds }}
          users={users.filter((u) => u.id !== note.authorId)}
          canEdit
          onChange={(next) => {
            startTransition(async () => {
              const res = await setNoteVisibilityAction(
                note.id,
                next.isPublic,
                next.allowedViewerIds,
              );
              if (!res.ok) {
                toast.error(res.error);
                return;
              }
              router.refresh();
            });
          }}
          disabled={pending}
        />
      </ResponsiveModal>

      {/* Elimina */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Eliminare «{note.title || "Nota senza titolo"}»?
            </AlertDialogTitle>
            <AlertDialogDescription>
              La nota verrà spostata nel cestino. Potrai ripristinarla da lì finché non
              svuoti il cestino.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                startTransition(async () => {
                  const fd = new FormData();
                  fd.set("id", note.id);
                  const result = await deleteNoteAction({} as NoteState, fd);
                  if (result.error) {
                    toast.error(result.error);
                    return;
                  }
                  toast.success("Nota eliminata");
                  setConfirmDelete(false);
                  onDeleted?.();
                  router.refresh();
                });
              }}
            >
              {pending ? "Eliminazione…" : "Elimina"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return {
    pending,
    displayPinned,
    displayColor,
    copyLink,
    duplicate,
    togglePinned,
    pickColor,
    openRename: () => setRenameOpen(true),
    openMove: () => setMoveOpen(true),
    openVisibility: () => setVisOpen(true),
    openDelete: () => setConfirmDelete(true),
    modals,
  };
}

/**
 * Menu azioni della card nota (kebab), usato dalla card in board/lista (hover):
 * le voci che modificano la nota sono gate su `canEdit`; Apri/Copia link/
 * Duplica restano disponibili anche in sola lettura (copiare non tocca
 * l'originale). La visibilità la cambia solo
 * l'autore (`isAuthor`, mai un bypass owner/admin — privacy vera, v.
 * note.permissions). Nella quick-view (v. note-quick-view.tsx) le stesse
 * azioni sono inline invece che dietro questo kebab — condividono gli handler
 * e i dialog via `useNoteActions`.
 */
export function NoteCardMenu({
  note,
  canEdit,
  isAuthor,
  users,
  folders,
  triggerClassName,
  hideOpen = false,
  openDuplicate = false,
  onDeleted,
}: {
  note: NoteData;
  canEdit: boolean;
  isAuthor: boolean;
  users: { id: string; name: string }[];
  folders: NoteFolderData[];
  triggerClassName?: string;
  /** Nasconde la voce "Apri": usato dall'editor a tutto schermo, dove il kebab
   * vive già sulla pagina della nota (v. note-editor-page.tsx). */
  hideOpen?: boolean;
  /** Dopo "Duplica" naviga alla copia (v. `useNoteActions`). */
  openDuplicate?: boolean;
  /** Chiamato subito dopo una cancellazione riuscita, prima del round-trip di
   * router.refresh() — usato dalla quick-view per chiudersi immediatamente
   * invece di restare aperta e stale (v. note-quick-view.tsx). */
  onDeleted?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const {
    pending,
    displayPinned,
    copyLink,
    duplicate,
    togglePinned,
    pickColor,
    openRename,
    openMove,
    openVisibility,
    openDelete,
    modals,
  } = useNoteActions(note, { users, folders, onDeleted, openDuplicate });

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className={cn("text-muted-foreground", triggerClassName)}
            aria-label="Azioni nota"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {!hideOpen ? (
            <DropdownMenuItem asChild>
              <Link href={noteHref(note.id)}>
                <SquareArrowOutUpRight className="size-3.5" />
                Apri
              </Link>
            </DropdownMenuItem>
          ) : null}
          {canEdit ? (
            <DropdownMenuItem onSelect={openRename}>
              <Pencil className="size-3.5" />
              Rinomina
            </DropdownMenuItem>
          ) : null}
          {canEdit ? (
            <DropdownMenuItem onSelect={openMove}>
              <FolderInput className="size-3.5" />
              Sposta in cartella…
            </DropdownMenuItem>
          ) : null}
          {canEdit ? (
            <DropdownMenuItem onSelect={togglePinned} disabled={pending}>
              {displayPinned ? (
                <>
                  <PinOff className="size-3.5" />
                  Rilascia
                </>
              ) : (
                <>
                  <Pin className="size-3.5" />
                  Fissa
                </>
              )}
            </DropdownMenuItem>
          ) : null}
          {canEdit ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Palette className="size-3.5" />
                Colore
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onSelect={() => pickColor(null)} disabled={pending}>
                  <span className="size-2.5 shrink-0 rounded-full border border-muted-foreground/40" />
                  Nessuno
                </DropdownMenuItem>
                {NOTE_COLOR_OPTIONS.map((c) => (
                  <DropdownMenuItem
                    key={c.value}
                    onSelect={() => pickColor(c.value)}
                    disabled={pending}
                  >
                    <span className={cn("size-2.5 shrink-0 rounded-full", c.dotClass)} />
                    {c.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {isAuthor ? (
            <DropdownMenuItem onSelect={openVisibility}>
              <Eye className="size-3.5" />
              Visibilità
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={copyLink}>
            <Link2 className="size-3.5" />
            Copia link
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={duplicate} disabled={pending}>
            <Copy className="size-3.5" />
            Duplica
          </DropdownMenuItem>
          {canEdit ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={openDelete}>
                <Trash2 className="size-3.5" />
                Elimina
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {modals}
    </>
  );
}

function RenameNoteModal({
  note,
  open,
  onOpenChange,
  onDone,
}: {
  note: NoteData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(note.title ?? "");
  const [pending, startTransition] = useTransition();
  const formId = `note-rename-${note.id}`;

  function submit() {
    startTransition(async () => {
      const res = await renameNoteAction(note.id, name.trim());
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Nota rinominata");
      onOpenChange(false);
      onDone();
    });
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) setName(note.title ?? "");
      }}
      title="Rinomina nota"
      className="sm:max-w-sm"
      footer={
        <ModalFormFooter
          formId={formId}
          submitLabel="Salva"
          pendingLabel="Salvataggio…"
          pending={pending}
          onCancel={() => onOpenChange(false)}
        />
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Titolo nota…" />
      </form>
    </ResponsiveModal>
  );
}

/** Esportato: riusato anche dal pannello Dettagli dell'editor (sezione "Cartella"). */
export function MoveNoteModal({
  note,
  folders,
  open,
  onOpenChange,
  onDone,
}: {
  note: NoteData;
  folders: NoteFolderData[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const flat = flattenFolderTree(buildFolderTree(folders));

  function moveTo(folderId: string | null) {
    startTransition(async () => {
      const res = await moveNoteToFolderAction(note.id, folderId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Nota spostata");
      onOpenChange(false);
      onDone();
    });
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Sposta in cartella"
      description={`Scegli dove spostare «${note.title || "questa nota"}».`}
      className="sm:max-w-sm"
      footer={undefined}
    >
      <div className="-mx-1 max-h-80 space-y-0.5 overflow-y-auto px-1">
        <button
          type="button"
          disabled={pending}
          onClick={() => moveTo(null)}
          className={cn(
            "flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted",
            !note.folderId && "bg-muted font-medium",
          )}
        >
          Nessuna cartella
        </button>
        {flat.map((f) => (
          <button
            key={f.id}
            type="button"
            disabled={pending}
            onClick={() => moveTo(f.id)}
            style={{ paddingLeft: `${8 + f.depth * 16}px` }}
            className={cn(
              "flex w-full items-center truncate rounded-md py-1.5 pr-2 text-left text-sm transition-colors hover:bg-muted",
              note.folderId === f.id && "bg-muted font-medium",
            )}
          >
            {f.name}
          </button>
        ))}
      </div>
    </ResponsiveModal>
  );
}
