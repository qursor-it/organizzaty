"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FolderPlus, Globe, Lock, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import {
  AlertDialog,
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  VisibilityPicker,
  type VisibilityValue,
} from "@/app/dashboard/note/visibility-picker";
import { addExpandedFolderId } from "./file-folder-tree";
import {
  createFileFolderAction,
  deleteFileFolderAction,
  renameFileFolderAction,
  setFileFolderVisibilityAction,
  type FileFolderActionState,
} from "./folder-actions";

/**
 * Kebab di gestione di una cartella dei caricamenti diretti: rinomina, nuova
 * sottocartella, visibilità (solo creatore) ed eliminazione (creatore o chi
 * gestisce il modulo). Gemello di quello delle note — stessa AlertDialog a tre
 * scelte sull'eliminazione, con l'avvertenza in più che per i file la
 * cancellazione è definitiva anche sullo storage.
 */
export function FolderActionsMenu({
  folder,
  users,
  canManageVisibility,
  canDelete,
  parentHref,
}: {
  folder: {
    id: string;
    name: string;
    createdById: string;
    isPublic: boolean;
    allowedViewerIds: string[];
  };
  users: { id: string; name: string }[];
  canManageVisibility: boolean;
  canDelete: boolean;
  parentHref: string;
}) {
  const router = useRouter();
  const [renameOpen, setRenameOpen] = useState(false);
  const [newSubfolderOpen, setNewSubfolderOpen] = useState(false);
  const [visOpen, setVisOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [name, setName] = useState(folder.name);
  const [subfolderName, setSubfolderName] = useState("");
  const [renaming, startRename] = useTransition();
  const [creatingSubfolder, startCreateSubfolder] = useTransition();
  const [deleting, startDelete] = useTransition();
  // Per-istanza: il menu è reso una volta per cartella, l'id deriva
  // dall'entità per non avere id duplicati nel DOM.
  const renameFormId = `file-folder-rename-${folder.id}`;
  const newSubfolderFormId = `file-folder-new-sub-${folder.id}`;

  const [visibility, setVisibility] = useState<VisibilityValue>({
    isPublic: folder.isPublic,
    allowedViewerIds: folder.allowedViewerIds,
  });
  const [visPending, startVis] = useTransition();

  function doDelete(deleteContents: boolean) {
    startDelete(async () => {
      const fd = new FormData();
      fd.set("id", folder.id);
      fd.set("deleteContents", deleteContents ? "true" : "false");
      const res = await deleteFileFolderAction({} as FileFolderActionState, fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(deleteContents ? "Cartella e contenuto eliminati" : "Cartella eliminata");
      setConfirmDelete(false);
      router.push(parentHref);
    });
  }

  function submitRename() {
    const trimmed = name.trim();
    if (!trimmed) return;
    startRename(async () => {
      const fd = new FormData();
      fd.set("id", folder.id);
      fd.set("name", trimmed);
      const res = await renameFileFolderAction({} as FileFolderActionState, fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success("Cartella rinominata");
      setRenameOpen(false);
      router.refresh();
    });
  }

  function submitNewSubfolder() {
    const trimmed = subfolderName.trim();
    if (!trimmed) return;
    startCreateSubfolder(async () => {
      const fd = new FormData();
      fd.set("name", trimmed);
      fd.set("parentId", folder.id);
      const res = await createFileFolderAction({} as FileFolderActionState, fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      // La cartella genitore deve risultare espansa così la sottocartella
      // appena creata è visibile: il menu non ha accesso allo stato React
      // dell'albero (vive in un altro componente), quindi si scrive
      // direttamente la chiave localStorage che l'albero legge al mount.
      addExpandedFolderId(folder.id);
      toast.success("Sottocartella creata");
      setNewSubfolderOpen(false);
      setSubfolderName("");
      router.refresh();
    });
  }

  function handleVisibilityChange(next: VisibilityValue) {
    const prev = visibility;
    setVisibility(next);
    startVis(async () => {
      const res = await setFileFolderVisibilityAction(
        folder.id,
        next.isPublic,
        next.allowedViewerIds,
      );
      if (!res.ok) {
        setVisibility(prev);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground"
            title="Azioni cartella"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
            <Pencil className="size-3.5" />
            Rinomina
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setNewSubfolderOpen(true)}>
            <FolderPlus className="size-3.5" />
            Nuova sottocartella
          </DropdownMenuItem>
          {canManageVisibility ? (
            <DropdownMenuItem onSelect={() => setVisOpen(true)}>
              {folder.isPublic ? <Globe className="size-3.5" /> : <Lock className="size-3.5" />}
              Visibilità
            </DropdownMenuItem>
          ) : null}
          {canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                <Trash2 className="size-3.5" />
                Elimina
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Rinomina */}
      <ResponsiveModal
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title="Rinomina cartella"
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId={renameFormId}
            submitLabel="Salva"
            pendingLabel="Salvataggio…"
            pending={renaming}
            disabled={name.trim().length === 0}
            onCancel={() => setRenameOpen(false)}
          />
        }
      >
        <form
          id={renameFormId}
          onSubmit={(e) => {
            e.preventDefault();
            submitRename();
          }}
        >
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </form>
      </ResponsiveModal>

      {/* Nuova sottocartella */}
      <ResponsiveModal
        open={newSubfolderOpen}
        onOpenChange={(next) => {
          setNewSubfolderOpen(next);
          if (next) setSubfolderName("");
        }}
        title="Nuova sottocartella"
        description={`Dentro «${folder.name}».`}
        className="sm:max-w-sm"
        footer={
          <ModalFormFooter
            formId={newSubfolderFormId}
            submitLabel="Crea"
            pendingLabel="Creazione…"
            pending={creatingSubfolder}
            disabled={subfolderName.trim().length === 0}
            onCancel={() => setNewSubfolderOpen(false)}
          />
        }
      >
        <form
          id={newSubfolderFormId}
          onSubmit={(e) => {
            e.preventDefault();
            submitNewSubfolder();
          }}
        >
          <Input
            autoFocus
            value={subfolderName}
            onChange={(e) => setSubfolderName(e.target.value)}
            placeholder="Nome…"
          />
        </form>
      </ResponsiveModal>

      {/* Visibilità: il VisibilityPicker salva da sé ad ogni cambio, non c'è
          un submit — footer omesso invece di inventare un bottone. */}
      <ResponsiveModal
        open={visOpen}
        onOpenChange={setVisOpen}
        title="Visibilità cartella"
        description={`Chi può vedere «${folder.name}» e il suo contenuto.`}
        className="sm:max-w-sm"
        footer={undefined}
      >
        <VisibilityPicker
          value={visibility}
          users={users.filter((u) => u.id !== folder.createdById)}
          canEdit
          onChange={handleVisibilityChange}
          disabled={visPending}
        />
      </ResponsiveModal>

      {/* Elimina: scelta tra tenere il contenuto (risalirlo) o eliminarlo */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare la cartella «{folder.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Cosa vuoi fare con i file e le sottocartelle al suo interno? I file eliminati
              vengono rimossi definitivamente dallo storage: non c&apos;è cestino.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-col sm:gap-2 sm:space-x-0">
            <Button variant="outline" disabled={deleting} onClick={() => doDelete(false)}>
              Tieni i file (spostali su di un livello)
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => doDelete(true)}>
              Elimina anche file e sottocartelle
            </Button>
            <AlertDialogCancel disabled={deleting} className="sm:mt-0">
              Annulla
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
