"use client";

import { useRef, useState } from "react";
import { useLongTask } from "@/hooks/use-long-task";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
import { FileDropZone } from "@/app/dashboard/_components/file-drop-zone";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { formatBytes, formatSize } from "@/lib/format-size";
// Stessa whitelist (tipi MIME + estensioni) del modulo di invio pubblico: i
// file ammessi sono gli stessi da entrambi i lati del link, e riscriverla qui
// significherebbe farla divergere alla prima aggiunta.
import { UPLOAD_ACCEPT } from "@/app/s/[token]/share-upload-files";
import { addShareFileAction, removeShareFileAction } from "./actions";

export interface ShareFileData {
  id: string;
  fileName: string;
  fileSize: number;
}

/**
 * Gestione dei file di una condivisione di tipo INVIO: quelli che l'esterno
 * scarica dal link. Non esiste per le richieste file — lì gli allegati sono
 * quelli ricevuti, e si lavorano dall'inbox "Ricevuti".
 *
 * Un file per volta, in sequenza: l'azione porta i byte nel corpo della
 * richiesta, e sparare dieci upload insieme li fa rallentare tutti (stessa
 * scelta del modulo pubblico).
 */
export function ShareFilesDialog({
  shareId,
  shareTitle,
  files,
  maxUploadBytes,
  canManage,
  open,
  onOpenChange,
}: {
  shareId: string;
  shareTitle: string;
  files: ShareFileData[];
  /** `MAX_UPLOAD_BYTES` del server: qui non si legge `process.env`. */
  maxUploadBytes: number;
  canManage: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, startUpload] = useLongTask();
  const [pendingNames, setPendingNames] = useState<string[]>([]);

  function upload(selected: File[]) {
    for (const file of selected) {
      if (file.size > maxUploadBytes) {
        toast.error(`"${file.name}" è troppo grande (max ${formatBytes(maxUploadBytes)})`);
        continue;
      }
      const body = new FormData();
      body.set("shareId", shareId);
      body.set("file", file);
      const name = file.name;
      setPendingNames((prev) => [...prev, name]);
      startUpload(async () => {
        try {
          const result = await addShareFileAction(body);
          if (!result.ok) {
            toast.error(result.error);
            return;
          }
          toast.success(`"${name}" caricato`);
          router.refresh();
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Caricamento non riuscito",
          );
        } finally {
          setPendingNames((prev) => prev.filter((n) => n !== name));
        }
      });
    }
  }

  function handleInput(event: React.ChangeEvent<HTMLInputElement>) {
    // Materializza l'array PRIMA di azzerare il value: su Chromium azzerarlo
    // svuota la FileList viva a cui punta `event.target.files`.
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (selected.length > 0) upload(selected);
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Gestisci file"
      description={`File scaricabili dal link «${shareTitle}».`}
    >
      <FileDropZone
        onDrop={upload}
        accept={UPLOAD_ACCEPT}
        disabled={!canManage || uploading}
      >
        <div className="space-y-3">
          {files.length === 0 && pendingNames.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nessun file. Chi apre il link non troverebbe niente da scaricare.
            </p>
          ) : (
            <ul className="space-y-1">
              {files.map((file) => (
                <li
                  key={file.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <span
                    className="min-w-0 flex-1 truncate text-sm font-medium"
                    title={file.fileName}
                  >
                    {file.fileName}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {formatSize(file.fileSize)}
                  </span>
                  {canManage ? (
                    <ConfirmDeleteButton
                      id={file.id}
                      action={(formData) => removeShareFileAction(shareId, formData)}
                      label="Rimuovi"
                      title={`Rimuovere «${file.fileName}»?`}
                      description="Il file viene tolto dal link ed eliminato definitivamente dallo storage. L'operazione non è reversibile."
                      success="File rimosso"
                      iconOnly
                    />
                  ) : null}
                </li>
              ))}
              {pendingNames.map((name) => (
                <li
                  key={`pending-${name}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3"
                >
                  <span className="min-w-0 truncate text-sm text-muted-foreground">
                    {name}
                  </span>
                  <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
                </li>
              ))}
            </ul>
          )}

          {canManage ? (
            <>
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                className="flex w-full flex-col items-center gap-1 rounded-xl border border-dashed px-3 py-5 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/50 hover:text-foreground disabled:opacity-60"
              >
                {uploading ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <Upload className="size-5" />
                )}
                <span>
                  Trascina qui i file o{" "}
                  <span className="font-medium underline">sfoglia</span>
                </span>
                <span className="text-xs">Massimo {formatBytes(maxUploadBytes)} per file</span>
              </button>
              {/* Senza `name`: i byte li spedisce `upload()`, non un submit. */}
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={UPLOAD_ACCEPT}
                className="hidden"
                onChange={handleInput}
              />
            </>
          ) : null}
        </div>
      </FileDropZone>
    </ResponsiveModal>
  );
}
