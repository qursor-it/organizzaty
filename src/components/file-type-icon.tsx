import {
  File as FileGeneric,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import { fileIconName } from "@/lib/mime-utils";

const MIME_ICONS = {
  Image: FileImage,
  FileText: FileText,
  FileSpreadsheet: FileSpreadsheet,
  FileArchive: FileArchive,
  File: FileGeneric,
} as const;

/**
 * Icona della famiglia di un file (immagine, documento, foglio, archivio),
 * derivata dal MIME: unica resa per tabella file, allegati e pagine pubbliche
 * di condivisione, così lo stesso file non cambia faccia da una lista all'altra.
 */
export function FileTypeIcon({ mime, className }: { mime: string; className?: string }) {
  const Icon = MIME_ICONS[fileIconName(mime) as keyof typeof MIME_ICONS] ?? FileGeneric;
  return <Icon className={className} />;
}
