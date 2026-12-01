import type { ExportJob } from "@/generated/prisma/client";
import { publishTopic, userTopic } from "@/lib/collab/publish";
import { withOrganization } from "@/lib/organization-context";
import { enqueueMail } from "@/modules/mailer/mail-queue";
import { findMailRecipients } from "@/modules/mailer/mail-recipients";
import { appUrl, renderExportReady } from "@/modules/mailer/templates";
import { insertMany } from "@/modules/notifications/notification.repository";
import { exclusionMessage, type ExclusionSummary } from "./export.privacy";

export const EXPORT_NOTIFICATION_URL = "/dashboard/impostazioni#esportazione";

/** `ExportJob.exclusions` e' il riepilogo del task 3; un JSON diverso (riga vecchia o vuota) non da' frase. */
function readSummary(value: unknown): ExclusionSummary | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<ExclusionSummary>;
  if (typeof v.total !== "number" || !v.byClass || typeof v.byClass.A !== "number" || typeof v.byClass.B !== "number") return null;
  return { total: v.total, byClass: v.byClass, byTable: v.byTable ?? {} };
}

/**
 * Avviso a chi ha chiesto l'esportazione: notifica in-app, tipo `export_ready`
 * o `export_failed`. Nessun altro la riceve. Il testo non contiene mai il
 * titolo o il contenuto di un elemento privato: solo conteggi.
 *
 * Insieme alla notifica parte un'email, solo a chi l'ha chiesta e solo se la notifica e' nuova:
 * porta alla scheda delle Impostazioni, mai il link firmato del download. L'invio passa dalla coda
 * (non aspetta l'SMTP) e non fa mai fallire il job.
 */
export async function announceExport(job: ExportJob, outcome: "ready" | "failed"): Promise<void> {
  const ready = outcome === "ready";
  const snippet = ready
    ? [exclusionMessage(readSummary(job.exclusions) ?? { total: 0, byClass: { A: 0, B: 0 }, byTable: {} })]
        .filter((x): x is string => !!x)
        .join(" ") || null
    : job.error;
  const inserted = await withOrganization(job.organizationId, () =>
    insertMany([
      {
        userId: job.requestedById,
        type: ready ? "export_ready" : "export_failed",
        actorId: null,
        title: ready ? "Il tuo archivio è pronto" : "L'esportazione non è riuscita",
        snippet,
        url: EXPORT_NOTIFICATION_URL,
        entityType: "ExportJob",
        entityId: job.id,
      },
    ]),
  );
  await Promise.all(inserted.map((userId) => publishTopic(userTopic(userId))));
  await mailExportOutcome(job, ready ? "ready" : "failed", inserted);
}

async function mailExportOutcome(job: ExportJob, outcome: "ready" | "failed", notified: string[]): Promise<void> {
  try {
    if (!notified.includes(job.requestedById)) return;
    const url = appUrl(EXPORT_NOTIFICATION_URL);
    if (url === null) {
      console.info("[mail] archivio: email non inviata, manca APP_URL");
      return;
    }
    const [recipient] = await findMailRecipients([job.requestedById]);
    if (!recipient) return;
    const rendered = renderExportReady({ name: recipient.name, outcome, url });
    enqueueMail({ kind: "export_ready", to: recipient.email, ...rendered });
  } catch (error) {
    console.error("[export] email non preparata:", error instanceof Error ? error.name : error);
  }
}
