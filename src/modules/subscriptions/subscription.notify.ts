import { publishTopic, userTopic } from "@/lib/collab/publish";
import { withOrganization } from "@/lib/organization-context";
import { enqueueMail } from "@/modules/mailer/mail-queue";
import { findMailRecipients, findOrganizationName } from "@/modules/mailer/mail-recipients";
import { appUrl, renderSubscriptionWarning } from "@/modules/mailer/templates";
import { insertMany } from "@/modules/notifications/notification.repository";
import { listMemberUserIds, listOwnerUserIds } from "./subscription.repository";

export const SUBSCRIPTION_NOTIFICATION_URL = "/dashboard/impostazioni";
/** Con l'azienda bloccata le Impostazioni non si aprono: l'email porta alla pagina di blocco. */
export const LOCKED_NOTIFICATION_URL = "/bloccato";

export type SubscriptionWarning = {
  organizationId: string;
  daysLeft: 7 | 3 | 1;
  /** `trial`: fine della prova. `deletion`: cancellazione dei dati di un'azienda bloccata. */
  kind: "trial" | "deletion";
  /** Chi riceve l'avviso. Default `owners`; `members` (gli altri membri attivi) solo per la cancellazione. */
  audience?: "owners" | "members";
  /** Solo cancellazione: il giorno dell'avviso entra nell'id della notifica, cosi' un avviso nuovo non e' scartato come doppione di uno vecchio non letto. */
  at?: Date;
  /** Solo cancellazione: `request` = chiesta dall'owner o dalla piattaforma (con `scheduledFor`), `locked` (default) = azienda bloccata da tempo. */
  reason?: "locked" | "request";
  scheduledFor?: Date;
  /** Solo `request`: "come richiesto" vale solo per le richieste dell'owner (default vero); false per quelle della piattaforma. */
  requestedByOwner?: boolean;
};

const dateLabel = (d: Date | undefined) => (d ? d.toLocaleDateString("it-IT", { timeZone: "Europe/Rome" }) : undefined);

function wording({ daysLeft, kind, audience, reason, scheduledFor, requestedByOwner }: Pick<SubscriptionWarning, "daysLeft" | "kind" | "audience" | "reason" | "scheduledFor" | "requestedByOwner">): { title: string; snippet: string } {
  const when = daysLeft === 1 ? "domani" : `tra ${daysLeft} giorni`;
  if (kind === "trial") {
    return {
      title: daysLeft === 1 ? "La prova finisce domani" : `La prova finisce tra ${daysLeft} giorni`,
      snippet: "Finita la prova l'azienda resta consultabile ma non si potrà più scrivere: scegli un piano per continuare.",
    };
  }
  if (audience === "members") {
    return {
      title: `L'azienda verrà cancellata ${when}`,
      snippet: "Scarica i tuoi dati personali: puoi lasciare l'azienda prima della cancellazione.",
    };
  }
  if (reason === "request") {
    const date = dateLabel(scheduledFor);
    return {
      title: `L'azienda verrà cancellata ${date ? `il ${date}` : when}${requestedByOwner === false ? "" : ", come richiesto"}`,
      snippet: "Per annullare la cancellazione o scaricare i dati apri la pagina dedicata.",
    };
  }
  return {
    title: `I dati dell'azienda verranno cancellati ${when}`,
    snippet: "L'azienda è bloccata da tempo: esporta i dati o riattiva il piano prima della cancellazione.",
  };
}

/**
 * Avviso agli owner (o, per la cancellazione, ai membri) dell'azienda: notifica in-app di tipo `subscription_warning`.
 * Il testo non contiene dati dell'azienda, solo la scadenza.
 *
 * L'email va solo agli owner che hanno ricevuto la notifica nuova: la deduplicazione della
 * notifica e' quella dell'email, quindi un secondo giro con la stessa soglia non rimanda niente.
 * L'invio passa dalla coda: il giro del cron non aspetta l'SMTP e non fallisce per l'email.
 */
export async function announceSubscriptionWarning(input: SubscriptionWarning): Promise<boolean> {
  const audience = input.audience ?? "owners";
  if (audience === "members" && input.kind !== "deletion") return false;
  const owners = audience === "members" ? await listMemberUserIds(input.organizationId) : await listOwnerUserIds(input.organizationId);
  if (owners.length === 0) return false;
  const { title, snippet } = wording({ ...input, audience });
  // Una notifica a testa per scadenza: la chiave di dedup e' (tipo, entita', entita'), quindi l'id porta la soglia.
  const stamp = input.kind === "deletion" && input.at ? `:${input.at.toISOString().slice(0, 13)}` : "";
  const entityId = `${input.organizationId}:${input.kind}:${input.daysLeft}${stamp}`;
  const url = audience === "members" || input.reason === "request" ? LOCKED_NOTIFICATION_URL : SUBSCRIPTION_NOTIFICATION_URL;
  const inserted = await withOrganization(input.organizationId, () =>
    insertMany(
      owners.map((userId) => ({
        userId,
        type: "subscription_warning",
        actorId: null,
        title,
        snippet,
        url,
        entityType: "Subscription",
        entityId,
      })),
    ),
  );
  await Promise.all(inserted.map((userId) => publishTopic(userTopic(userId))));
  return (await mailWarning({ ...input, audience }, inserted)) > 0;
}

/** Quante email sono state accodate. */
async function mailWarning(input: SubscriptionWarning, notified: string[]): Promise<number> {
  try {
    if (notified.length === 0) return 0;
    const url = appUrl(input.kind === "deletion" ? LOCKED_NOTIFICATION_URL : SUBSCRIPTION_NOTIFICATION_URL);
    if (url === null) {
      console.info(`[mail] avviso ${input.kind === "deletion" ? "di cancellazione" : "di fine prova"}: email non inviata, manca APP_URL`);
      return 0;
    }
    const [recipients, organizationName] = await Promise.all([findMailRecipients(notified), findOrganizationName(input.organizationId)]);
    for (const r of recipients) {
      const rendered = renderSubscriptionWarning({
        name: r.name,
        organizationName: organizationName ?? "la tua azienda",
        kind: input.kind,
        audience: input.audience ?? "owners",
        reason: input.reason,
        requestedByOwner: input.requestedByOwner,
        dateLabel: dateLabel(input.scheduledFor),
        daysLeft: input.daysLeft,
        url,
      });
      enqueueMail({ kind: "subscription_warning", to: r.email, ...rendered });
    }
    return recipients.length;
  } catch (error) {
    console.error("[subscription] email non preparata:", error instanceof Error ? error.name : error);
    return 0;
  }
}
