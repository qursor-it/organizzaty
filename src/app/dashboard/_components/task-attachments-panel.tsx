"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, MoreHorizontal, Trash2 } from "lucide-react";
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
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDeleteButton } from "./confirm-delete-button";

export interface TaskAttachmentView {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

/**
 * Menu "..." dell'header sezione Allegati: scarica/elimina tutti gli
 * allegati in blocco. Il download in blocco crea un <a download> per file,
 * scaglionato: click multipli ravvicinati su anchor diversi vengono
 * bloccati da alcuni browser se sparati nello stesso tick.
 */
export function TaskAttachmentsMenu({
  images,
  canManage,
  deleteAction,
}: {
  images: TaskAttachmentView[];
  canManage: boolean;
  deleteAction: (formData: FormData) => void | Promise<void>;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  function downloadAll() {
    images.forEach((img, i) => {
      setTimeout(() => {
        const a = document.createElement("a");
        a.href = `/api/v1/attachments/${img.id}/download`;
        a.download = img.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, i * 250);
    });
  }

  async function deleteAll() {
    setDeleting(true);
    try {
      for (const img of images) {
        const fd = new FormData();
        fd.set("id", img.id);
        await deleteAction(fd);
      }
      toast.success("Allegati eliminati");
      setConfirmOpen(false);
      router.refresh();
    } catch {
      toast.error("Eliminazione non riuscita");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            aria-label="Altre azioni allegati"
            title="Altre azioni"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={downloadAll}>
            <Download className="h-4 w-4" />
            Scarica tutto
          </DropdownMenuItem>
          {canManage ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>
              <Trash2 className="h-4 w-4" />
              Elimina tutto
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare tutti gli allegati?</AlertDialogTitle>
            <AlertDialogDescription>
              {images.length === 1
                ? "L'allegato verrà eliminato definitivamente dallo storage."
                : `Tutti e ${images.length} gli allegati verranno eliminati definitivamente dallo storage.`}{" "}
              L&apos;operazione non è reversibile.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                deleteAll();
              }}
            >
              {deleting ? "Eliminazione..." : "Elimina tutto"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Griglia di miniature (piccole) degli allegati (immagini) di un task. Solo
 * lettura + eliminazione: il caricamento vive nel bottone "+allegato" sotto
 * il titolo (TaskAttachmentButton), non qui. Click su una miniatura apre
 * un'anteprima grande in un dialog, invece di scaricare/navigare via — il
 * link di download diretto forza Content-Disposition: attachment, quindi
 * non è adatto a un click "guarda l'immagine".
 */
export function TaskAttachmentsPanel({
  images,
  canManage,
  deleteAction,
}: {
  images: TaskAttachmentView[];
  canManage: boolean;
  deleteAction: (formData: FormData) => void | Promise<void>;
}) {
  // previewId non viene mai azzerato in chiusura (solo previewOpen): se lo
  // svuotassimo subito, l'immagine sparirebbe dal DOM prima che l'animazione
  // di chiusura del Dialog finisca, con uno scatto visibile.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const preview = images.find((img) => img.id === previewId) ?? null;

  if (images.length === 0) {
    return <p className="px-1 text-xs text-muted-foreground">Nessun allegato.</p>;
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {images.map((img) => (
          <div
            key={img.id}
            className="group relative h-[125px] w-[156px] shrink-0 overflow-hidden rounded-md border bg-muted/40"
          >
            <button
              type="button"
              onClick={() => {
                setPreviewId(img.id);
                setPreviewOpen(true);
              }}
              className="block h-full w-full"
              title={img.fileName}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- immagine caricata dall'utente, servita dalla nostra API di storage, non ottimizzabile da next/image */}
              <img
                src={`/api/v1/attachments/${img.id}/preview`}
                alt={img.fileName}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            </button>
            {canManage ? (
              <ConfirmDeleteButton
                id={img.id}
                action={deleteAction}
                title={`Eliminare l'allegato «${img.fileName}»?`}
                description="Il file verrà eliminato definitivamente dallo storage. L'operazione non è reversibile."
                success="Allegato eliminato"
                trigger={
                  <button
                    type="button"
                    aria-label={`Elimina ${img.fileName}`}
                    className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-sm bg-background/90 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                }
              />
            ) : null}
          </div>
        ))}
      </div>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogTitle className="truncate pr-6 text-sm font-medium">
            {preview?.fileName}
          </DialogTitle>
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- vedi sopra
            <img
              src={`/api/v1/attachments/${preview.id}/preview`}
              alt={preview.fileName}
              className="max-h-[70dvh] w-full rounded-md object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
