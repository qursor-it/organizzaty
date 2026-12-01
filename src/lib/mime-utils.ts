const PREVIEWABLE_IMAGES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

const PREVIEWABLE_TEXT = new Set(["text/plain", "text/csv"]);

export function isPreviewableImage(mime: string): boolean {
  return PREVIEWABLE_IMAGES.has(mime);
}

export function isPreviewablePdf(mime: string): boolean {
  return mime === "application/pdf";
}

export function isPreviewableText(mime: string): boolean {
  return PREVIEWABLE_TEXT.has(mime);
}

export function isPreviewable(mime: string): boolean {
  return isPreviewableImage(mime) || isPreviewablePdf(mime) || isPreviewableText(mime);
}

export function fileIconName(mime: string): string {
  if (isPreviewableImage(mime)) return "Image";
  if (isPreviewablePdf(mime)) return "FileText";
  if (isPreviewableText(mime)) return "FileText";
  if (mime.includes("spreadsheet") || mime.includes("excel") || mime === "text/csv")
    return "FileSpreadsheet";
  if (mime.includes("word") || mime.includes("document")) return "FileText";
  if (mime === "application/zip") return "FileArchive";
  return "File";
}
