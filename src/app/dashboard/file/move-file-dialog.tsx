"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { buildFolderTree, flattenFolderTree } from "@/lib/folder-tree";
import { cn } from "@/lib/utils";
import type { FileFolderData } from "@/modules/file-folders/file-folder.types";
import { moveFileAction } from "./file-actions";

/**
 * Picker della cartella di destinazione per un caricamento diretto: l'albero
 * appiattito in ordine depth-first con l'indentazione a `depth * 16`, più la
 * voce "Radice" per toglierlo da ogni cartella (stesso pattern di MoveNoteModal).
 */
export function MoveFileDialog({
  file,
  folders,
  open,
  onOpenChange,
}: {
  file: { id: string; fileName: string; folderId: string | null };
  folders: FileFolderData[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const flat = flattenFolderTree(buildFolderTree(folders));

  function moveTo(folderId: string | null) {
    startTransition(async () => {
      const res = await moveFileAction(file.id, folderId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("File spostato");
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Sposta in cartella"
      description={`Scegli dove spostare «${file.fileName}».`}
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
            !file.folderId && "bg-muted font-medium",
          )}
        >
          Radice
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
              file.folderId === f.id && "bg-muted font-medium",
            )}
          >
            {f.name}
          </button>
        ))}
      </div>
    </ResponsiveModal>
  );
}
