"use client";

import { Download, PackageOpen } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRome } from "@/lib/datetime";
import { EXPORT_PHASE_LABELS, type ExportJobView, type ExportPhase } from "@/modules/exports/export.types";

/** Ogni quanto si rilegge lo stato mentre l'archivio e' in preparazione. */
export const EXPORT_POLL_MS = 3000;

/** Lo stato come arriva dal server (la pagina) o dall'API (JSON: le date sono testo). */
export type ExportJobState = Omit<ExportJobView, "expiresAt"> & { expiresAt: Date | string | null };

const WHEN: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" };

const isActive = (job: ExportJobState | null) => job?.status === "queued" || job?.status === "running";

function phaseText(job: ExportJobState): string {
  if (job.status === "queued") return "In attesa di partire.";
  const label = job.phase && job.phase in EXPORT_PHASE_LABELS ? EXPORT_PHASE_LABELS[job.phase as ExportPhase] : null;
  return label ? `Sto lavorando: ${label}.` : "Sto lavorando.";
}

function sizeText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Card «Esporta i dati dell'azienda»: l'owner prepara un archivio zip con tutti i
 * dati dell'azienda, da importare in un'altra installazione di Organizzaty. La pagina la mostra
 * solo all'owner; i
 * permessi li ricontrolla l'API. Mentre l'archivio e' in preparazione rilegge
 * lo stato ogni 3 secondi.
 */
export function OrganizationExportCard({ initialJob }: { initialJob: ExportJobState | null }) {
  const [job, setJob] = useState<ExportJobState | null>(initialJob);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/export", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { data: { job: ExportJobState | null } };
      setJob(body.data.job);
    } catch {
      // Rete assente: si riprova al prossimo giro.
    }
  }, []);

  const polling = isActive(job);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void refresh(), EXPORT_POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  async function prepare() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/export", { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? "Non è stato possibile avviare la preparazione. Riprova.");
        return;
      }
      await refresh();
    } catch {
      setError("Non è stato possibile avviare la preparazione. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  const ready = job?.status === "ready";
  const expiresAt = job?.expiresAt ? new Date(job.expiresAt) : null;

  return (
    <Card id="esportazione">
      <CardHeader>
        <CardTitle>Esporta i dati dell&apos;azienda</CardTitle>
        <CardDescription>
          Prepara un archivio con i dati e i file dell&apos;azienda, pensato per essere aperto con Organizzaty sul
          computer. I contenuti privati degli altri membri (per esempio le loro note personali) non sono inclusi.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {job ? (
          <div className="flex flex-col gap-1 text-sm" data-testid="export-status" aria-live="polite">
            {isActive(job) ? <p>{phaseText(job)}</p> : null}
            {ready ? (
              <p>
                L&apos;archivio è pronto
                {job.archiveSize !== null ? ` (${sizeText(job.archiveSize)})` : ""}
                {expiresAt ? `, valido fino al ${formatRome(expiresAt, WHEN)}` : ""}.
              </p>
            ) : null}
            {job.status === "failed" ? (
              <p className="text-destructive">{job.error ?? "La preparazione non è riuscita."} Puoi riprovare.</p>
            ) : null}
            {job.status === "expired" ? <p>L&apos;ultimo archivio è scaduto: preparane uno nuovo.</p> : null}
            {ready && job.exclusions && job.exclusions.total > 0 ? (
              <p className="text-muted-foreground" data-testid="export-exclusions">
                Non sono inclusi {job.exclusions.total} elementi privati di altri membri (note, task, finanza personale).
              </p>
            ) : null}
            {ready && job.warnings.length > 0 ? (
              <div data-testid="export-warnings">
                <p className="font-medium">Attenzione, qualcosa non è entrato nell&apos;archivio:</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {job.warnings.slice(0, 10).map((w, i) => (
                    <li key={i}>{w.message}</li>
                  ))}
                  {job.warnings.length > 10 ? <li>e altri {job.warnings.length - 10} avvisi.</li> : null}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Non hai ancora preparato nessun archivio.</p>
        )}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void prepare()} disabled={busy || polling}>
            <PackageOpen className="size-4" />
            Prepara l&apos;archivio
          </Button>
          {ready && job ? (
            <Button asChild size="sm">
              <a href={`/api/v1/export/${job.id}/download`}>
                <Download className="size-4" />
                Scarica
              </a>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
