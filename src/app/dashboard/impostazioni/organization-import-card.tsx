"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IMPORT_ERROR_MESSAGES } from "@/modules/imports/import.schema";
import type { ImportErrorCode } from "@/modules/imports/import.types";
import { ImportCompleteError, ImportUploadError, uploadArchive } from "./import-upload";

/** Ogni quanto si rilegge lo stato mentre l'importazione e' in corso. */
export const IMPORT_POLL_MS = 3000;

export type ImportJobState = {
  id: string;
  status: "uploading" | "queued" | "running" | "done" | "failed" | "aborted" | "expired";
  phase: string | null;
  archiveSize: number | null;
  error: string | null;
};

export const IMPORT_PHASE_LABELS: Record<string, string> = {
  controllo: "Controllo dell'archivio",
  ripristino: "Lettura dei dati",
  schema: "Aggiornamento alla versione attuale",
  verifica: "Verifica",
  file: "Caricamento dei file",
  copia: "Copia dei dati",
  chiusura: "Chiusura",
};

const isActive = (job: ImportJobState | null) => job?.status === "queued" || job?.status === "running";

function errorText(code: string | null): string {
  return (code && IMPORT_ERROR_MESSAGES[code as ImportErrorCode]) || "L'importazione non è riuscita. Puoi riprovare.";
}

function phaseText(job: ImportJobState): string {
  if (job.status === "queued") return "In attesa di partire.";
  const label = job.phase ? IMPORT_PHASE_LABELS[job.phase] : null;
  return label ? `Sto lavorando: ${label}.` : "Sto lavorando.";
}

function sizeText(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Card «Importa un archivio»: l'owner di un'azienda vuota carica un archivio di Organizzaty
 * (esportato con «Esporta i dati»). La pagina la mostra solo quando serve; i permessi li ricontrolla l'API.
 */
export function OrganizationImportCard({
  initialJob,
  maxBytes,
}: {
  initialJob: ImportJobState | null;
  maxBytes: number;
}) {
  const router = useRouter();
  const [job, setJob] = useState<ImportJobState | null>(initialJob);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [completing, setCompleting] = useState(false);
  const progressRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const doneRef = useRef(initialJob?.status === "done");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/import", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { data: { job: ImportJobState | null } };
      setJob(body.data.job);
    } catch {
      // Rete assente: si riprova al prossimo giro.
    }
  }, []);

  const polling = isActive(job);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void refresh(), IMPORT_POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  useEffect(() => {
    if (job?.status === "done" && !doneRef.current) {
      doneRef.current = true;
      router.refresh();
    }
  }, [job?.status, router]);

  const uploading = progress !== null;
  // Il caricamento e' appena partito: il focus passa all'area di avanzamento (l'input file sparisce).
  useEffect(() => {
    if (uploading) progressRef.current?.focus();
  }, [uploading]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > maxBytes) {
      setError(`Il file è troppo grande: il massimo è ${sizeText(maxBytes)}.`);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgress(0);
    try {
      await uploadArchive(file, {
        onProgress: (f) => setProgress(f),
        onCompleting: () => setCompleting(true),
        signal: controller.signal,
      });
      setProgress(null);
      await refresh();
    } catch (err) {
      setProgress(null);
      if (err instanceof ImportCompleteError) {
        // Il completamento e' partito: lo stato vero e' sul server, niente abort ne' errore definitivo.
        setError(err.importCode ? errorText(err.importCode) : err.message);
        await refresh();
      } else if (controller.signal.aborted) setError("Caricamento annullato.");
      else if (err instanceof ImportUploadError && err.importCode) setError(errorText(err.importCode));
      else setError(err instanceof Error ? err.message : "Il caricamento non è riuscito. Riprova.");
    } finally {
      abortRef.current = null;
      setCompleting(false);
      setBusy(false);
    }
  }

  async function abortStale() {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/import/${job.id}/abort`, { method: "POST" });
      if (res.status === 409) {
        // Il job ha gia' cambiato stato (completato, annullato): si rilegge, non c'e' nulla da riprovare.
        await refresh();
        return;
      }
      if (!res.ok) {
        setError("Non è stato possibile annullare. Riprova.");
        return;
      }
      setJob(null);
    } catch {
      setError("Non è stato possibile annullare. Riprova.");
    } finally {
      setBusy(false);
    }
  }

  const interrupted = job?.status === "uploading" && progress === null && !busy;
  const canPick = !uploading && !polling && !interrupted && job?.status !== "done";
  const percent = Math.round((progress ?? 0) * 100);
  // L'annuncio a voce cambia a scatti del 10%: a ogni 1% sommergerebbe chi usa uno screen reader.
  const announced = Math.min(100, Math.floor(percent / 10) * 10);

  return (
    <Card id="importazione">
      <CardHeader>
        <CardTitle>Importa un archivio</CardTitle>
        <CardDescription>
          Carica un archivio di Organizzaty creato con «Esporta i dati». L&apos;azienda deve essere
          vuota: l&apos;importazione la riempie con i dati dell&apos;archivio.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {canPick ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="import-archive" className="text-sm font-medium">
              Archivio (.zip)
            </label>
            <input
              id="import-archive"
              type="file"
              accept=".zip,application/zip"
              disabled={busy}
              className="text-sm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void onFile(file);
              }}
            />
          </div>
        ) : null}
        {uploading ? (
          <div ref={progressRef} tabIndex={-1} className="flex flex-col gap-2 outline-none" data-testid="import-progress">
            <div
              role="progressbar"
              aria-label="Avanzamento del caricamento"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 w-full overflow-hidden rounded bg-muted"
            >
              <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
            <p className="text-sm">Caricamento in corso: {percent}%</p>
            <p className="sr-only" aria-live="polite">
              {completing ? "Completamento in corso." : `Caricamento al ${announced}%`}
            </p>
            {completing ? (
              <p className="text-sm">Sto completando il caricamento...</p>
            ) : (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => abortRef.current?.abort()}>
                  Annulla
                </Button>
              </div>
            )}
          </div>
        ) : null}
        <div className="flex flex-col gap-1 text-sm" data-testid="import-status" aria-live="polite">
          {interrupted ? <p>Caricamento interrotto.</p> : null}
          {isActive(job) && job ? <p>{phaseText(job)}</p> : null}
          {job?.status === "done" ? <p>Importazione completata.</p> : null}
          {job?.status === "failed" ? <p className="text-destructive">{errorText(job.error)}</p> : null}
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {interrupted ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void abortStale()}>
              <Upload className="size-4" />
              Annulla e riprova
            </Button>
          ) : null}
          {job?.status === "done" ? (
            <Button asChild size="sm">
              <Link href="/dashboard">Vai al cruscotto</Link>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
