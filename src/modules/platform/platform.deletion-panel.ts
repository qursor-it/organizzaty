import { deletionNoticesReady } from "@/modules/org-deletion/org-deletion.notices";
import { findDeletionRow, getDeletionSettings } from "@/modules/org-deletion/org-deletion.repository";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";

export interface DeletionPanelData {
  /** Esecuzione accesa e posta pronta: senza, "Avvia la cancellazione" e' spento. */
  canStart: boolean;
  graceDays: number;
  /** La richiesta dell'azienda (state scheduled o running); `null` se non c'e'. */
  request: {
    scheduledFor: Date;
    phase: string | null;
    /** Dal punto di non ritorno non si annulla piu'. */
    started: boolean;
    lastError: string | null;
    /** Solo conteggi: righe per tabella e file, mai id. */
    rows: Record<string, number>;
    files: number;
  } | null;
  /** Esecuzione spenta con una richiesta in corso: la data va riconfermata. */
  paused: boolean;
}

function counts(progress: unknown): { rows: Record<string, number>; files: number } {
  const p = (progress ?? {}) as { rows?: Record<string, unknown>; files?: unknown };
  const rows: Record<string, number> = {};
  for (const [k, v] of Object.entries(p.rows ?? {})) if (typeof v === "number") rows[k] = v;
  return { rows, files: typeof p.files === "number" ? p.files : 0 };
}

/** Sola lettura per la scheda dell'azienda: stato della cancellazione e se si puo' avviarne una. */
export async function getDeletionPanel(admin: PlatformAdminActor, organizationId: string): Promise<DeletionPanelData> {
  if (!admin?.id) throw new Error("getDeletionPanel richiede un amministratore verificato");
  const settings = await getDeletionSettings();
  const row = await findDeletionRow(organizationId);
  const active = row && (row.state === "scheduled" || row.state === "running") ? row : null;
  return {
    canStart: settings.runEnabled && deletionNoticesReady(),
    graceDays: settings.graceDays,
    request: active && {
      scheduledFor: active.scheduledFor,
      phase: active.phase,
      started: active.startedAt !== null,
      lastError: active.lastError,
      ...counts(active.progress),
    },
    paused: active !== null && !settings.runEnabled,
  };
}
