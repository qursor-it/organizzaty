"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { useLongTask } from "@/hooks/use-long-task";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Image as ImageIcon, Loader2, Paperclip, Upload } from "lucide-react";
import type { ActionResult } from "@/lib/action-result";
import { formatBytes } from "@/lib/format-size";
import { cn } from "@/lib/utils";
import { DEFAULT_MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { uploadAttachmentAction } from "./attachment-actions";
import { isFileDrag } from "./file-drop-zone";

import type { ATTACHMENT_ENTITY_TYPES } from "@/modules/attachments/attachment.schema";

type EntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

/**
 * Destinazione di upload aggiuntiva della pagina, oltre agli allegati (es. il
 * logo del cliente). Tutti i campi sono serializzabili: la dichiara il server
 * component della pagina, che passa la server action così com'è.
 */
export interface PageDropTarget {
  id: string;
  label: string;
  hint?: string;
  icon?: "image" | "file";
  /** MIME ammessi; un file fuori lista viene scartato con un toast. */
  accept?: readonly string[];
  maxBytes?: number;
  /** Destinazione a file singolo: si usa il primo file rilasciato. */
  single?: boolean;
  /** Riceve un FormData con `file` più i `fields`. */
  action: (formData: FormData) => Promise<ActionResult>;
  fields?: Record<string, string>;
  success?: string;
}

interface PageDropZoneProps {
  entityType: EntityType;
  entityId: string;
  clientId?: string;
  canUpload: boolean;
  maxUploadBytes?: number;
  targets?: PageDropTarget[];
  children: ReactNode;
}

const ATTACHMENTS_TARGET_ID = "attachments";

/**
 * Drop zone a livello di pagina: avvolge l'intero contenuto e mostra un overlay
 * full-screen quando si trascina un file sopra.
 *
 * Senza `targets` il drop in un punto qualsiasi va agli allegati. Con altre
 * destinazioni (es. il logo del cliente) l'overlay mostra una zona per ognuna
 * e il file va a quella su cui lo si rilascia; rilasciarlo fuori dalle zone
 * non carica niente, perché non si può indovinare quale fosse la scelta.
 *
 * L'`AttachmentSection` interna usa `stopPropagation` sugli eventi drag, quindi
 * non c'è conflitto: drop sulla sezione allegati → gestito dalla sezione;
 * drop altrove sulla pagina → gestito da qui.
 *
 * I drag senza file (es. un blocco dell'editor spostato con la maniglia) vengono
 * ignorati e lasciati al loro gestore.
 */
export function PageDropZone({
  entityType,
  entityId,
  clientId,
  canUpload,
  maxUploadBytes = DEFAULT_MAX_UPLOAD_BYTES,
  targets = [],
  children,
}: PageDropZoneProps) {
  const router = useRouter();
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [uploading, startUpload] = useLongTask();
  const counterRef = useRef(0);
  const multi = targets.length > 0;

  const run = useCallback(
    (action: (fd: FormData) => Promise<ActionResult>, fd: FormData, success: string) => {
      startUpload(async () => {
        try {
          const result = await action(fd);
          if (!result.ok) {
            toast.error(result.error);
            return;
          }
          toast.success(success);
          router.refresh();
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Caricamento non riuscito",
          );
        }
      });
    },
    [router, startUpload],
  );

  const uploadAttachments = useCallback(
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
        run(uploadAttachmentAction, fd, `"${file.name}" caricato`);
      }
    },
    [entityType, entityId, clientId, maxUploadBytes, run],
  );

  const uploadToTarget = useCallback(
    (target: PageDropTarget, files: File[]) => {
      if (target.single && files.length > 1) {
        toast.info(`${target.label}: si usa solo il primo file`);
      }
      for (const file of target.single ? files.slice(0, 1) : files) {
        if (target.accept && !target.accept.includes(file.type)) {
          toast.error(`"${file.name}": formato non ammesso per ${target.label}`);
          continue;
        }
        if (target.maxBytes && file.size > target.maxBytes) {
          toast.error(
            `"${file.name}" è troppo grande (max ${formatBytes(target.maxBytes)})`,
          );
          continue;
        }
        const fd = new FormData();
        for (const [k, v] of Object.entries(target.fields ?? {})) fd.set(k, v);
        fd.set("file", file);
        run(target.action, fd, target.success ?? `"${file.name}" caricato`);
      }
    },
    [run],
  );

  const reset = useCallback(() => {
    counterRef.current = 0;
    setDragging(false);
    setHovered(null);
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    counterRef.current++;
    if (counterRef.current === 1) setDragging(true);
  }, []);

  const handleDragLeave = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      counterRef.current--;
      if (counterRef.current <= 0) reset();
    },
    [reset],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      // Con più zone, il dragover arriva qui solo fuori da esse (le zone lo
      // fermano): nessuna evidenziata e nessun drop consentito.
      if (multi) {
        setHovered(null);
        e.dataTransfer.dropEffect = "none";
      } else {
        e.dataTransfer.dropEffect = "copy";
      }
    },
    [multi],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      reset();
      if (multi) return;
      const dropped = Array.from(e.dataTransfer.files);
      if (dropped.length > 0) uploadAttachments(dropped);
    },
    [multi, reset, uploadAttachments],
  );

  if (!canUpload) return <>{children}</>;

  const zones = [
    {
      id: ATTACHMENTS_TARGET_ID,
      label: "Allegati",
      hint: "I file verranno aggiunti agli allegati",
      Icon: Paperclip,
      onFiles: uploadAttachments,
    },
    ...targets.map((t) => ({
      id: t.id,
      label: t.label,
      hint: t.hint,
      Icon: t.icon === "image" ? ImageIcon : Upload,
      onFiles: (files: File[]) => uploadToTarget(t, files),
    })),
  ];

  return (
    <div
      className="relative"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {children}

      {dragging && !multi ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-background px-12 py-10 shadow-lg">
            <Upload className="h-10 w-10 text-primary" />
            <p className="text-lg font-semibold text-foreground">
              Rilascia per caricare
            </p>
            <p className="text-sm text-muted-foreground">
              I file verranno aggiunti agli allegati
            </p>
          </div>
        </div>
      ) : null}

      {dragging && multi ? (
        <div
          data-testid="page-drop-overlay"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-background/80 p-6 backdrop-blur-sm"
        >
          <p className="text-sm text-muted-foreground">
            Rilascia il file sulla destinazione
          </p>
          <div className="grid w-full max-w-3xl gap-4 sm:grid-cols-2">
            {zones.map(({ id, label, hint, Icon, onFiles }) => (
              <div
                key={id}
                role="region"
                aria-label={label}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "copy";
                  setHovered(id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const dropped = Array.from(e.dataTransfer.files);
                  reset();
                  if (dropped.length > 0) onFiles(dropped);
                }}
                className={cn(
                  "flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed bg-background px-8 py-12 text-center shadow-lg transition-colors",
                  hovered === id
                    ? "border-primary bg-primary/5"
                    : "border-muted-foreground/30",
                )}
              >
                <Icon
                  className={cn(
                    "pointer-events-none h-10 w-10",
                    hovered === id ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <p className="pointer-events-none text-lg font-semibold text-foreground">
                  {label}
                </p>
                {hint ? (
                  <p className="pointer-events-none text-sm text-muted-foreground">
                    {hint}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {uploading ? (
        <div className="pointer-events-none fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg border bg-background px-4 py-2.5 shadow-md">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span className="text-sm font-medium">Caricamento in corso…</span>
        </div>
      ) : null}
    </div>
  );
}
