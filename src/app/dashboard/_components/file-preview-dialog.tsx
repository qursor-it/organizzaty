"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { formatSize } from "@/lib/format-size";
import {
  isPreviewableImage,
  isPreviewablePdf,
  isPreviewableText,
} from "@/lib/mime-utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";

export interface PreviewFile {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

interface FilePreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  file: PreviewFile | null;
  files?: PreviewFile[];
}

function TextPreview({ id }: { id: string }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/attachments/${id}/preview`)
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.text();
      })
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (error) return <p className="text-sm text-muted-foreground">Impossibile caricare il file.</p>;
  if (content === null) return <p className="text-sm text-muted-foreground">Caricamento…</p>;
  return (
    <pre className="max-h-[70dvh] overflow-auto rounded-md bg-muted p-4 text-sm">
      {content}
    </pre>
  );
}

export function FilePreviewDialog({
  open,
  onOpenChange,
  file,
  files,
}: FilePreviewDialogProps) {
  const list = files ?? (file ? [file] : []);
  const currentIndex = file ? list.findIndex((f) => f.id === file.id) : -1;
  // Niente frecce se il file aperto non è nella lista (currentIndex < 0):
  // senza posizione corrente la navigazione non avrebbe un punto di partenza.
  const hasNav = list.length > 1 && currentIndex >= 0;

  const [activeFile, setActiveFile] = useState<PreviewFile | null>(file);

  useEffect(() => {
    setActiveFile(file);
  }, [file]);

  const goTo = useCallback(
    (delta: number) => {
      if (!hasNav || currentIndex < 0) return;
      const idx = activeFile ? list.findIndex((f) => f.id === activeFile.id) : currentIndex;
      const next = (idx + delta + list.length) % list.length;
      setActiveFile(list[next]);
    },
    [activeFile, list, hasNav, currentIndex],
  );

  useEffect(() => {
    if (!open || !hasNav) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "ArrowLeft") goTo(-1);
      if (e.key === "ArrowRight") goTo(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, hasNav, goTo]);

  const current = activeFile;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogTitle className="truncate pr-6 text-sm font-medium">
          {current?.fileName}
          {current ? (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {formatSize(current.fileSize)}
            </span>
          ) : null}
        </DialogTitle>

        {current ? (
          <div className="relative">
            {isPreviewableImage(current.mimeType) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/attachments/${current.id}/preview`}
                alt={current.fileName}
                className="max-h-[70dvh] w-full rounded-md object-contain"
              />
            ) : isPreviewablePdf(current.mimeType) ? (
              <iframe
                src={`/api/v1/attachments/${current.id}/preview`}
                title={current.fileName}
                className="h-[70dvh] w-full rounded-md border"
              />
            ) : isPreviewableText(current.mimeType) ? (
              <TextPreview id={current.id} />
            ) : (
              <div className="flex flex-col items-center gap-4 py-12 text-muted-foreground">
                <p className="text-sm">Anteprima non disponibile per questo tipo di file.</p>
              </div>
            )}

            {hasNav ? (
              <>
                <Button
                  variant="outline"
                  size="icon"
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-background/80"
                  onClick={() => goTo(-1)}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-background/80"
                  onClick={() => goTo(1)}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </>
            ) : null}
          </div>
        ) : null}

        {current ? (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" asChild>
              <a href={`/api/v1/attachments/${current.id}/download`}>
                <Download className="mr-2 h-4 w-4" />
                Scarica
              </a>
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
