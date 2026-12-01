import { enqueueMail } from "@/modules/mailer/mail-queue";
import { findMemberRecipients, findOrganizationName, findOwnerRecipients } from "@/modules/mailer/mail-recipients";
import { appUrl, renderDeletion } from "@/modules/mailer/templates";
import * as repo from "./org-deletion.repository";

/**
 * Le email della cancellazione (C2, 6c). Agganci di `DeletionHooks` (richiesta e annullo) e di `DeletionRunOptions`
 * (inizio e fine). Best effort: un errore si registra e non cambia l'esito dell'operazione.
 */

const BLOCKED_PATH = "/bloccato";
/** Ripiego se il nome non si legge: il modello lo usa anche a inizio frase e nell'oggetto. */
const FALLBACK_NAME = "La tua azienda";

function guard(label: string, fn: () => Promise<void>): Promise<void> {
  return fn().catch((error) => {
    console.error(`[org-deletion] email ${label} non preparata:`, error instanceof Error ? error.name : error);
  });
}

export async function notifyDeletionRequested(e: { organizationId: string; scheduledFor: Date; origin: "owner" | "platform" }): Promise<void> {
  await guard("richiesta", async () => {
    const url = appUrl(BLOCKED_PATH);
    if (url === null) return;
    // Con l'esecuzione spenta la data non vale: le email non la citano.
    const scheduledFor = (await repo.getDeletionSettings()).runEnabled ? e.scheduledFor : null;
    const [owners, members, org] = await Promise.all([
      findOwnerRecipients(e.organizationId),
      findMemberRecipients(e.organizationId),
      findOrganizationName(e.organizationId),
    ]);
    const organizationName = org ?? FALLBACK_NAME;
    for (const r of owners) {
      enqueueMail({ kind: "deletion", to: r.email, ...renderDeletion({ kind: "requested", audience: "owner", scheduledFor, origin: e.origin, url, name: r.name, organizationName }) });
    }
    for (const r of members) {
      enqueueMail({ kind: "deletion", to: r.email, ...renderDeletion({ kind: "requested", audience: "member", scheduledFor, origin: e.origin, url, name: r.name, organizationName }) });
    }
  });
}

export async function notifyDeletionCancelled(e: { organizationId: string; origin: "owner" | "platform" }): Promise<void> {
  await guard("annullo", async () => {
    const url = appUrl("/dashboard");
    if (url === null) return;
    const [owners, members, org] = await Promise.all([
      findOwnerRecipients(e.organizationId),
      findMemberRecipients(e.organizationId),
      findOrganizationName(e.organizationId),
    ]);
    for (const r of [...owners, ...members]) {
      enqueueMail({ kind: "deletion", to: r.email, ...renderDeletion({ kind: "cancelled", url, name: r.name, organizationName: org ?? FALLBACK_NAME }) });
    }
  });
}

// Limite noto: la coda delle email e' in memoria; un riavvio dopo l'accodamento perde l'avviso e la marca resta scritta.
/**
 * "E' iniziata, non si puo' piu' annullare". La Partenza puo' rifarsi (un giro che fallisce dopo l'aggancio):
 * una marca in `progress.startedMailed` evita il secondo invio. La marca si scrive dopo l'accodamento.
 */
export async function notifyDeletionStarted(e: { organizationId: string }): Promise<void> {
  await guard("inizio", async () => {
    const current = await repo.getDeletion(e.organizationId);
    const progress = (current?.progress ?? {}) as Record<string, unknown>;
    if (progress.startedMailed === true) return;
    const [owners, members, org] = await Promise.all([
      findOwnerRecipients(e.organizationId),
      findMemberRecipients(e.organizationId),
      findOrganizationName(e.organizationId),
    ]);
    for (const r of [...owners, ...members]) {
      enqueueMail({ kind: "deletion", to: r.email, ...renderDeletion({ kind: "started", name: r.name, organizationName: org ?? FALLBACK_NAME }) });
    }
    await repo.updateDeletion(e.organizationId, { progress: { ...progress, startedMailed: true } as object });
  });
}

/** Fine, ai destinatari e col nome letti dal motore prima di togliere le membership. */
export async function notifyDeletionFinished(e: {
  organizationId: string;
  organizationName?: string | null;
  recipients: { email: string; name: string }[];
}): Promise<void> {
  await guard("fine", async () => {
    for (const r of e.recipients) {
      enqueueMail({ kind: "deletion", to: r.email, ...renderDeletion({ kind: "finished", name: r.name, organizationName: e.organizationName ?? FALLBACK_NAME }) });
    }
  });
}
