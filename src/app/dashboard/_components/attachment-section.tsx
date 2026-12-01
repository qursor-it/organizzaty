"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLongTask } from "@/hooks/use-long-task";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Download,
  Grid3X3,
  List,
  Loader2,
  MoreHorizontal,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { formatBytes, formatSize } from "@/lib/format-size";
import { isPreviewableImage } from "@/lib/mime-utils";
import { cn } from "@/lib/utils";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  uploadAttachmentAction,
  deleteAttachmentAction,
} from "./attachment-actions";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import { FileDropZone } from "./file-drop-zone";
import {
  FilePreviewDialog,
  type PreviewFile,
} from "./file-preview-dialog";

import type { ATTACHMENT_ENTITY_TYPES } from "@/modules/attachments/attachment.schema";
import { FileTypeIcon } from "@/components/file-type-icon";

type EntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

export interface AttachmentView {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

/**
 * Menu «Scarica tutto / Elimina tutto». Vive fuori da AttachmentSection
 * perché non ha bisogno del suo stato (bastano gli id dei file): così la
 * variante compatta può montarlo nell'header della card che la contiene,
 * mentre la variante estesa lo tiene nella propria riga di intestazione.
 */
export function AttachmentBulkMenu({
  attachments,
  canDelete,
  onChanged,
}: {
  attachments: AttachmentView[];
  canDelete: boolean;
  /** Vedi `onChanged` di AttachmentSection. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (attachments.length === 0) return null;

  function downloadAll() {
    attachments.forEach((a, i) => {
      setTimeout(() => {
        const link = document.createElement("a");
        link.href = `/api/v1/attachments/${a.id}/download`;
        link.download = a.fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }, i * 250);
    });
  }

  async function deleteAll() {
    setDeleting(true);
    try {
      for (const a of attachments) {
        const fd = new FormData();
        fd.set("id", a.id);
        await deleteAttachmentAction(fd);
      }
      toast.success("Allegati eliminati");
      setConfirmOpen(false);
      onChanged?.();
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
          {canDelete ? (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setConfirmOpen(true)}
            >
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
              {attachments.length === 1
                ? "L'allegato verrà eliminato definitivamente dallo storage."
                : `Tutti e ${attachments.length} gli allegati verranno eliminati definitivamente dallo storage.`}{" "}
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

/** Riquadro di un allegato: anteprima immagine o icona + nome e dimensione. */
function AttachmentThumb({
  attachment,
  canDelete,
  className,
  showMeta = true,
  onOpen,
  onDeleted,
}: {
  attachment: AttachmentView;
  canDelete: boolean;
  className: string;
  /** Nome e dimensione dentro il riquadro. La variante compatta li mette
   * sotto, come didascalia, così valgono anche per le anteprime immagine. */
  showMeta?: boolean;
  onOpen: (file: AttachmentView) => void;
  onDeleted?: () => void;
}) {
  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-md border bg-muted/40",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(attachment)}
        className="flex h-full w-full items-center justify-center"
        title={attachment.fileName}
      >
        {isPreviewableImage(attachment.mimeType) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/v1/attachments/${attachment.id}/preview`}
            alt={attachment.fileName}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 px-2 text-center">
            <FileTypeIcon
              mime={attachment.mimeType}
              className="h-8 w-8 text-muted-foreground"
            />
            {showMeta ? (
              <>
                <span className="line-clamp-2 text-xs text-muted-foreground">
                  {attachment.fileName}
                </span>
                <span className="text-xs text-muted-foreground/70">
                  {formatSize(attachment.fileSize)}
                </span>
              </>
            ) : null}
          </div>
        )}
      </button>
      {canDelete ? (
        <ConfirmDeleteButton
          id={attachment.id}
          action={deleteAttachmentAction}
          title={`Eliminare l'allegato «${attachment.fileName}»?`}
          description="Il file verrà eliminato definitivamente dallo storage. L'operazione non è reversibile."
          success="Allegato eliminato"
          onSuccess={onDeleted}
          trigger={
            <button
              type="button"
              aria-label={`Elimina ${attachment.fileName}`}
              className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-sm bg-background/90 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-destructive group-hover:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          }
        />
      ) : null}
    </div>
  );
}

/** Segnaposto di un file in caricamento (spinner + nome). */
function PendingThumb({ name, className }: { name: string; className: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-md border border-dashed bg-muted/40",
        className,
      )}
    >
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      <span className="line-clamp-2 px-2 text-center text-xs text-muted-foreground">
        {name}
      </span>
    </div>
  );
}

interface AttachmentSectionProps {
  entityType: EntityType;
  entityId: string;
  attachments: AttachmentView[];
  canUpload: boolean;
  canDelete: boolean;
  clientId?: string;
  accept?: string;
  /**
   * `compact`: griglia a 3 colonne + dropzone tratteggiata, senza intestazione
   * propria (la dà la card che la contiene, insieme a AttachmentBulkMenu).
   * Pensata per il rail da 340px della scheda cliente.
   */
  variant?: "default" | "compact";
  /** Quanti riquadri mostrare prima del link «Tutti» (solo `compact`). */
  maxVisible?: number;
  /**
   * Nome di un evento `CustomEvent` sul `window` che apre il file picker di
   * questa sezione. Serve ai bottoni fuori dal componente (es. l'azione rapida
   * «Carica allegato» della scheda cliente) senza passarsi un ref attraverso
   * mezza pagina — il bottone fa `window.dispatchEvent(new CustomEvent(nome))`.
   */
  openPickerEvent?: string;
  /**
   * Limite di upload in byte, da passare col valore server `MAX_UPLOAD_BYTES`
   * (env-driven): qui serve solo a scartare subito i file troppo grandi senza
   * spedirli. Senza prop vale il default condiviso.
   */
  maxUploadBytes?: number;
  /**
   * Richiamata dopo un caricamento o un'eliminazione riusciti. Serve a chi
   * tiene gli allegati in stato client invece di riceverli dal server (il
   * modal del task sulla kanban, che li carica con una fetch): lì
   * `router.refresh()` non basta a mostrare il file appena caricato.
   */
  onChanged?: () => void;
}

export function AttachmentSection({
  entityType,
  entityId,
  attachments,
  canUpload,
  canDelete,
  clientId,
  accept,
  variant = "default",
  maxVisible = 6,
  openPickerEvent,
  maxUploadBytes = DEFAULT_MAX_UPLOAD_BYTES,
  onChanged,
}: AttachmentSectionProps) {
  const router = useRouter();
  const [uploading, startUpload] = useLongTask();
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [showAll, setShowAll] = useState(false);

  const [previewFile, setPreviewFile] = useState<PreviewFile | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [pendingFiles, setPendingFiles] = useState<string[]>([]);

  const handleFiles = useCallback(
    (files: File[]) => {
      for (const file of files) {
        if (file.size > maxUploadBytes) {
          toast.error(
            `"${file.name}" è troppo grande (max ${formatBytes(maxUploadBytes)})`,
          );
          continue;
        }
        const fd = new FormData();
        fd.set("entityType", entityType);
        fd.set("entityId", entityId);
        if (clientId) fd.set("clientId", clientId);
        fd.set("file", file);
        const name = file.name;
        setPendingFiles((prev) => [...prev, name]);
        startUpload(async () => {
          try {
            const result = await uploadAttachmentAction(fd);
            if (!result.ok) {
              toast.error(result.error);
              return;
            }
            toast.success(`"${name}" caricato`);
            onChanged?.();
            router.refresh();
          } catch (error) {
            const msg =
              error instanceof Error
                ? error.message
                : "Caricamento non riuscito";
            toast.error(msg);
            console.error("[upload]", error);
          } finally {
            setPendingFiles((prev) => prev.filter((n) => n !== name));
          }
        });
      }
    },
    [entityType, entityId, clientId, maxUploadBytes, onChanged, router, startUpload],
  );

  // Apertura del file picker da fuori (vedi `openPickerEvent`).
  useEffect(() => {
    if (!openPickerEvent || !canUpload) return;
    const open = () => inputRef.current?.click();
    window.addEventListener(openPickerEvent, open);
    return () => window.removeEventListener(openPickerEvent, open);
  }, [openPickerEvent, canUpload]);

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    // Materializza l'array PRIMA di azzerare il value: su Chromium azzerarlo
    // svuota la FileList viva a cui punterebbe `e.target.files`.
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;
    handleFiles(files);
  }

  function openPreview(file: AttachmentView) {
    setPreviewFile(file);
    setPreviewOpen(true);
  }

  const previewFiles: PreviewFile[] = attachments;

  const hiddenInput = (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      multiple
      className="hidden"
      onChange={handleFileInput}
    />
  );
  const preview = (
    <FilePreviewDialog
      open={previewOpen}
      onOpenChange={setPreviewOpen}
      file={previewFile}
      files={previewFiles}
    />
  );

  if (variant === "compact") {
    const visible = showAll ? attachments : attachments.slice(0, maxVisible);
    const hidden = attachments.length - visible.length;
    return (
      <FileDropZone onDrop={handleFiles} disabled={!canUpload || uploading}>
        <div className="space-y-3">
          {attachments.length === 0 && pendingFiles.length === 0 ? null : (
            <div className="grid grid-cols-3 gap-2">
              {pendingFiles.map((name) => (
                <PendingThumb
                  key={`pending-${name}`}
                  name={name}
                  className="aspect-square w-full"
                />
              ))}
              {visible.map((a) => (
                <div key={a.id} className="min-w-0">
                  <AttachmentThumb
                    attachment={a}
                    canDelete={canDelete}
                    className="aspect-square w-full"
                    showMeta={false}
                    onOpen={openPreview}
                    onDeleted={onChanged}
                  />
                  <p className="mt-1 truncate text-xs leading-tight" title={a.fileName}>
                    {a.fileName}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatSize(a.fileSize)}
                  </p>
                </div>
              ))}
            </div>
          )}

          {hidden > 0 || showAll ? (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="flex w-full items-center justify-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              {showAll ? "Mostra meno" : `Tutti · ${attachments.length}`}
              <span aria-hidden>{showAll ? "↑" : "→"}</span>
            </button>
          ) : null}

          {canUpload ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/50 hover:text-foreground disabled:opacity-60"
            >
              {pendingFiles.length > 0 ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              Trascina qui o <span className="font-medium underline">sfoglia</span>
            </button>
          ) : attachments.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">Nessun allegato.</p>
          ) : null}

          {hiddenInput}
          {preview}
        </div>
      </FileDropZone>
    );
  }

  return (
    <FileDropZone onDrop={handleFiles} disabled={!canUpload || uploading}>
      <div className="space-y-3">
        {/* Header */}
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">
            Allegati{attachments.length > 0 ? ` (${attachments.length})` : ""}
          </h3>
          <div className="ml-auto flex items-center gap-1">
            {attachments.length > 0 ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={view === "grid" ? "text-foreground" : "text-muted-foreground"}
                  onClick={() => setView("grid")}
                  title="Griglia"
                >
                  <Grid3X3 className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={view === "list" ? "text-foreground" : "text-muted-foreground"}
                  onClick={() => setView("list")}
                  title="Lista"
                >
                  <List className="h-4 w-4" />
                </Button>
                <AttachmentBulkMenu
                  attachments={attachments}
                  canDelete={canDelete}
                  onChanged={onChanged}
                />
              </>
            ) : null}
            {canUpload ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                aria-label="Aggiungi allegato"
                title="Aggiungi allegato"
              >
                {pendingFiles.length > 0 ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Content */}
        {attachments.length === 0 && pendingFiles.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">Nessun allegato.</p>
        ) : view === "grid" ? (
          <div className="flex flex-wrap gap-2">
            {attachments.map((a) => (
              <AttachmentThumb
                key={a.id}
                attachment={a}
                canDelete={canDelete}
                className="h-[125px] w-[156px] shrink-0"
                onOpen={openPreview}
                onDeleted={onChanged}
              />
            ))}
            {pendingFiles.map((name) => (
              <PendingThumb
                key={`pending-${name}`}
                name={name}
                className="h-[125px] w-[156px] shrink-0"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-1">
            {attachments.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <button
                  type="button"
                  onClick={() => openPreview(a)}
                  className="min-w-0 break-all text-left text-sm font-medium underline-offset-2 hover:underline"
                >
                  {a.fileName}
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {formatSize(a.fileSize)}
                  </span>
                  {canDelete ? (
                    <ConfirmDeleteButton
                      id={a.id}
                      action={deleteAttachmentAction}
                      title={`Eliminare l'allegato «${a.fileName}»?`}
                      description="Il file verrà eliminato definitivamente dallo storage. L'operazione non è reversibile."
                      success="Allegato eliminato"
                      onSuccess={onChanged}
                      iconOnly
                    />
                  ) : null}
                </div>
              </div>
            ))}
            {pendingFiles.map((name) => (
              <div
                key={`pending-${name}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3"
              >
                <span className="min-w-0 break-all text-sm text-muted-foreground">
                  {name}
                </span>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
              </div>
            ))}
          </div>
        )}

        {hiddenInput}
        {preview}
      </div>
    </FileDropZone>
  );
}
