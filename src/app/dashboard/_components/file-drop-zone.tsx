"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";

interface FileDropZoneProps {
  onDrop: (files: File[]) => void;
  accept?: string;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
}

/**
 * True solo se il drag porta file dal sistema operativo. I drag interni alla
 * pagina (es. un blocco dell'editor spostato dalla maniglia) non vanno
 * intercettati, altrimenti le drop zone ne rubano gli eventi.
 */
export function isFileDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes("Files");
}

export function FileDropZone({
  onDrop,
  accept,
  disabled,
  children,
  className,
}: FileDropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const counterRef = useRef(0);

  const acceptSet = accept
    ? new Set(accept.split(",").map((s) => s.trim().toLowerCase()))
    : null;

  function fileMatchesAccept(file: File): boolean {
    if (!acceptSet) return true;
    const mime = file.type.toLowerCase();
    for (const a of acceptSet) {
      if (a === mime) return true;
      if (a.endsWith("/*") && mime.startsWith(a.slice(0, -1))) return true;
      if (a.startsWith(".") && file.name.toLowerCase().endsWith(a)) return true;
    }
    return false;
  }

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (disabled) return;
      counterRef.current++;
      if (counterRef.current === 1) setDragging(true);
    },
    [disabled],
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    counterRef.current--;
    if (counterRef.current <= 0) {
      counterRef.current = 0;
      setDragging(false);
    }
  }, []);

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!disabled) e.dataTransfer.dropEffect = "copy";
    },
    [disabled],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      counterRef.current = 0;
      setDragging(false);
      if (disabled) return;
      const dropped = Array.from(e.dataTransfer.files).filter(fileMatchesAccept);
      if (dropped.length > 0) onDrop(dropped);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, onDrop, acceptSet],
  );

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className={cn("relative", className)}
    >
      {children}
      {dragging ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-md border-2 border-dashed border-primary bg-primary/5">
          <div className="flex items-center gap-2 text-sm font-medium text-primary">
            <Upload className="h-5 w-5" />
            Rilascia qui il file
          </div>
        </div>
      ) : null}
    </div>
  );
}
