import type { ExportJobStatus } from "@/generated/prisma/client";

/** Fasi del job, nell'ordine in cui girano: il valore va in `ExportJob.phase`. */
export const EXPORT_PHASES = ["schema", "rows", "rewrite", "dump", "files", "upload"] as const;
export type ExportPhase = (typeof EXPORT_PHASES)[number];

/** Come la UI nomina ogni fase (la fase corrente e quella in cui un errore e' avvenuto). */
export const EXPORT_PHASE_LABELS: Record<ExportPhase, string> = {
  schema: "preparazione",
  rows: "copia dei dati",
  rewrite: "preparazione dell'archivio",
  dump: "creazione del database",
  files: "raccolta dei file",
  upload: "caricamento dell'archivio",
};

/** Giorni di vita di un archivio pronto. */
export const EXPORT_RETENTION_DAYS = 7;

/** Un job in `running` o `queued` da piu' di cosi' e' considerato interrotto. */
export const EXPORT_STUCK_AFTER_MS = 2 * 60 * 60 * 1000;

/** Tetto assoluto (scelta 9 del piano), sovrascrivibile con `HUB_EXPORT_MAX_BYTES`. */
export const EXPORT_DEFAULT_MAX_BYTES = 20 * 1024 ** 3;

/**
 * Un job resta `queued` solo il tempo tra la creazione e l'avvio della promessa
 * che lo esegue: se lo e' da piu' di cosi', il processo e' morto prima di
 * partire e il job non partira' mai.
 */
export const EXPORT_QUEUED_DEAD_AFTER_MS = 10 * 60 * 1000;

export const EXPORT_NOT_STARTED_MESSAGE = "L'esportazione non è partita, riprova.";

export const EXPORT_INTERRUPTED_MESSAGE = "Lavoro interrotto dal riavvio del servizio: richiedi una nuova esportazione.";

/** Avvertenza che non ferma l'esportazione: va in `ExportJob.warnings`. */
export type ExportWarning = {
  kind: "missing_file" | "excluded_file" | "former_members" | "truncated";
  /** Testo per l'utente. */
  message: string;
  key?: string;
};

export type ExportJobView = {
  id: string;
  status: ExportJobStatus;
  phase: string | null;
  archiveSize: number | null;
  fileCount: number | null;
  warnings: ExportWarning[];
  expiresAt: Date | null;
  error: string | null;
  /** Righe private di altri membri lasciate fuori, solo conteggi per classe (A: privacy, B: privati per l'agente). */
  exclusions: { total: number; byClass: { A: number; B: number } } | null;
};
