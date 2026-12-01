import { Download, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatRome } from "@/lib/datetime";
import { formatBytes } from "@/lib/format-size";
import type { QuoteVersionListItem } from "@/modules/quotes/quote.types";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { RegeneratePdfButton } from "./version-actions";

const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

/**
 * Storia del documento: ogni versione è una fotografia immutabile, con il suo
 * PDF. Una riga senza PDF non è un errore da nascondere — è una generazione
 * interrotta a metà (sidecar spento, storage irraggiungibile) che si ripara da
 * qui, senza rifare il documento.
 */
export function QuoteVersionsCard({
  quoteId,
  versions,
  manage,
}: {
  quoteId: string;
  versions: QuoteVersionListItem[];
  manage: boolean;
}) {
  return (
    <SectionCard id="versioni" title="Versioni del documento" icon={Layers} count={versions.length}>
      {versions.length === 0 ? (
        <EmptyState
          title="Nessuna versione generata"
          hint="Una versione congela il documento com'è e ne stampa il PDF da inviare al cliente."
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {versions.map((version, index) => (
            <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted text-xs font-medium tabular-nums">
                  v{version.versionNumber}
                </span>
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-2 text-sm">
                    {version.pdfFileName ? (
                      <span className="truncate font-mono text-xs">{version.pdfFileName}</span>
                    ) : (
                      <span className="text-muted-foreground">PDF non generato</span>
                    )}
                    {index === 0 ? <Badge variant="outline">Ultima</Badge> : null}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatRome(version.createdAt, DATE_OPTIONS)}
                    {version.createdByName ? ` · ${version.createdByName}` : ""}
                    {version.pdfFileSize !== null ? ` · ${formatBytes(version.pdfFileSize)}` : ""}
                  </p>
                </div>
              </div>
              {version.hasPdf ? (
                <Button asChild variant="ghost" size="sm">
                  <a href={`/api/v1/quotes/${quoteId}/versions/${version.id}/pdf`}>
                    <Download className="size-4" />
                    Scarica PDF
                  </a>
                </Button>
              ) : manage ? (
                <RegeneratePdfButton quoteId={quoteId} versionId={version.id} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
