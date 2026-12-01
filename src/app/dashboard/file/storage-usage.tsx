import { FileText, Files, HardDrive, Upload } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBytes } from "@/lib/format-size";
import { cn } from "@/lib/utils";
import { DIRECT_FILE_FILTER } from "@/modules/attachments/attachment.schema";
import type { StorageUsage } from "@/modules/attachments/attachment.types";
import { MetricCard } from "../_components/metric-card";
import { fileCategory, OTHER_CATEGORY, QUOTE_PDF_CATEGORY } from "./file-categories";

/** Sotto questa quota del totale una categoria finisce in "Altro". */
const MIN_SEGMENT_SHARE = 0.02;

interface Segment {
  key: string;
  label: string;
  barClass: string;
  bytes: number;
}

/**
 * Segmenti della barra: una voce per categoria con byte, ordinate per peso, con
 * le briciole (<2% del totale) accorpate in "Altro" per non ridurre la legenda
 * a una fila di puntini illeggibili.
 */
function buildSegments(usage: StorageUsage): Segment[] {
  const raw: Segment[] = Object.entries(usage.byCategory)
    .filter(([, bucket]) => bucket.bytes > 0)
    .map(([key, bucket]) => {
      const meta = fileCategory(key);
      return { key, label: meta.plural, barClass: meta.barClass, bytes: bucket.bytes };
    });
  if (usage.quotePdf.bytes > 0) {
    raw.push({
      key: "quotePdf",
      label: QUOTE_PDF_CATEGORY.plural,
      barClass: QUOTE_PDF_CATEGORY.barClass,
      bytes: usage.quotePdf.bytes,
    });
  }

  raw.sort((a, b) => b.bytes - a.bytes);
  if (usage.totalBytes <= 0) return raw;

  const main: Segment[] = [];
  let otherBytes = 0;
  for (const segment of raw) {
    if (segment.bytes / usage.totalBytes < MIN_SEGMENT_SHARE) otherBytes += segment.bytes;
    else main.push(segment);
  }
  if (otherBytes > 0) {
    main.push({
      key: "other",
      label: OTHER_CATEGORY.plural,
      barClass: OTHER_CATEGORY.barClass,
      bytes: otherBytes,
    });
  }
  return main;
}

/**
 * Riepilogo dello spazio occupato della Panoramica: quattro card metrica più la
 * barra segmentata per categoria. Con un limite di spazio dell'azienda la barra è in scala
 * sul limite (il resto è spazio disponibile), senza limite mostra le proporzioni
 * tra le categorie.
 */
export function StorageUsageSection({ usage }: { usage: StorageUsage }) {
  const direct = usage.byCategory[DIRECT_FILE_FILTER] ?? { bytes: 0, count: 0 };
  const quotaPct =
    usage.quotaBytes && usage.quotaBytes > 0
      ? Math.min(100, (usage.totalBytes / usage.quotaBytes) * 100)
      : null;

  const segments = buildSegments(usage);
  // Denominatore della barra: la quota se configurata (così si vede quanto
  // spazio resta), altrimenti il totale occupato (proporzioni tra categorie).
  const scale =
    usage.quotaBytes && usage.quotaBytes > 0
      ? Math.max(usage.quotaBytes, usage.totalBytes)
      : usage.totalBytes;
  const availableBytes =
    usage.quotaBytes && usage.quotaBytes > 0
      ? Math.max(0, usage.quotaBytes - usage.totalBytes)
      : 0;

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          icon={HardDrive}
          label="Spazio occupato"
          value={formatBytes(usage.totalBytes)}
          hint={
            quotaPct !== null && usage.quotaBytes
              ? `${formatBytes(usage.totalBytes)} di ${formatBytes(usage.quotaBytes)} (${quotaPct.toFixed(0)}%)`
              : "Spazio su storage S3"
          }
        />
        <MetricCard
          icon={Files}
          label="File totali"
          value={usage.fileCount}
          hint="Allegati e PDF generati"
        />
        <MetricCard
          icon={Upload}
          label="Caricamenti diretti"
          value={formatBytes(direct.bytes)}
          hint={`${direct.count} file fuori dalle entità`}
        />
        <MetricCard
          icon={FileText}
          label="PDF preventivi"
          value={formatBytes(usage.quotePdf.bytes)}
          hint={`${usage.quotePdf.count} PDF generati`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Spazio per categoria</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {usage.totalBytes === 0 ? (
            <p className="text-sm text-muted-foreground">Nessun file caricato.</p>
          ) : (
            <>
              <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                {segments.map((s) => (
                  <div
                    key={s.key}
                    className={cn("h-full transition-[width]", s.barClass)}
                    style={{ width: `${scale > 0 ? (s.bytes / scale) * 100 : 0}%` }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {segments.map((s) => (
                  <span key={s.key} className="flex items-center gap-1.5">
                    <span className={cn("h-2 w-2 rounded-full", s.barClass)} />
                    {s.label} {formatBytes(s.bytes)}
                  </span>
                ))}
                {availableBytes > 0 ? (
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-muted-foreground/20" />
                    Disponibile {formatBytes(availableBytes)}
                  </span>
                ) : null}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
