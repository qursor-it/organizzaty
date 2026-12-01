"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatSize } from "@/lib/format-size";
import type { PublicShareFile } from "@/modules/file-shares/file-share.types";
import { FileTypeIcon } from "@/components/file-type-icon";

/**
 * Pausa fra un download e il successivo di "Scarica tutto". Serve a due cose:
 * non far partire N richieste insieme sullo stesso link (c'è un rate limit) e
 * dare al browser il tempo di accodare i salvataggi.
 */
const STAGGER_MS = 700;

function downloadUrl(token: string, fileId: string): string {
  return `/s/${encodeURIComponent(token)}/download/${encodeURIComponent(fileId)}`;
}

/**
 * Lista dei file scaricabili. Si vede SOLO dopo lo sblocco: la pagina la
 * costruisce a partire dal cookie verificato, non è mai nell'HTML del form
 * password.
 *
 * "Scarica tutto" innesca i download uno per uno, senza zip: creare un archivio
 * vorrebbe dire leggere in memoria tutti i file della condivisione a ogni clic,
 * e i browser sanno già salvare più file di fila (al primo dei quali possono
 * chiedere conferma: è il loro blocco sui download multipli, non un errore).
 */
export function ShareDownloadList({
  token,
  files,
}: {
  token: string;
  files: PublicShareFile[];
}) {
  const [busy, setBusy] = useState(false);

  async function downloadAll() {
    setBusy(true);
    try {
      for (const [index, file] of files.entries()) {
        const a = document.createElement("a");
        a.href = downloadUrl(token, file.id);
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (index < files.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, STAGGER_MS));
        }
      }
    } finally {
      setBusy(false);
    }
  }

  if (files.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        Non c&apos;è ancora nessun file in questa condivisione.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {files.map((file) => (
          <li
            key={file.id}
            className="flex items-center gap-3 rounded-xl border p-3"
          >
            <FileTypeIcon mime={file.mimeType} className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium" title={file.fileName}>
                {file.fileName}
              </span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {formatSize(file.fileSize)}
              </span>
            </span>
            <Button asChild variant="outline" size="sm">
              <a href={downloadUrl(token, file.id)}>
                <Download className="mr-1.5 size-3.5" />
                Scarica
              </a>
            </Button>
          </li>
        ))}
      </ul>

      {files.length > 1 ? (
        <Button
          type="button"
          className="h-11 w-full"
          onClick={downloadAll}
          disabled={busy}
        >
          <Download className="mr-1.5 size-4" />
          {busy ? "Download in corso…" : `Scarica tutto (${files.length} file)`}
        </Button>
      ) : null}
    </div>
  );
}
