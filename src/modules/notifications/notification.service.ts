import type { NotificationType } from "@/generated/prisma/client";
import { publishTopic, userTopic } from "@/lib/collab/publish";
import { formatRome } from "@/lib/datetime";
import { currentOrganizationId, withOrganization } from "@/lib/organization-context";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import type { NotificationInsert } from "@/lib/notifications-core";
import * as settingsRepo from "@/modules/settings/settings.repository";
import * as userRepo from "@/modules/users/user.repository";
import type { UserNotificationProfile } from "@/modules/users/user.types";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import { canUseNotifications } from "./notification.permissions";
import * as notificationRepo from "./notification.repository";
import { listNotificationsSchema, markReadSchema } from "./notification.schema";
import type { NotificationEvent, NotificationListResult } from "./notification.types";

const WEBHOOK_TIMEOUT_MS = 5000;

/** true se le notifiche sono attive globalmente e per questo specifico evento. */
function isEventEnabled(settings: AppSettingsData, event: NotificationEvent): boolean {
  if (!settings.discordEnabled) return false;
  switch (event.type) {
    case "task_assigned":
      return settings.discordNotifyTaskAssigned;
    case "calendar_event_participants":
      return settings.discordNotifyCalendarEvent;
    case "call_proposal_created":
      return settings.discordNotifyCallProposalCreated;
    case "call_proposal_confirmed":
      return settings.discordNotifyCallProposalConfirmed;
    case "call_proposal_declined":
      return settings.discordNotifyCallProposalDeclined;
    case "call_proposal_external_selected":
      return settings.discordNotifyCallProposalSelected;
    case "task_stale":
      return settings.discordNotifyTaskStale;
    case "lead_form_received":
      return settings.discordNotifyLeadReceived;
    // In-app only (campanella): niente colonna AppSettings dedicata, mai su Discord.
    case "mention":
    case "task_comment":
    case "file_share_submission_received":
    case "activity_reminder":
      return false;
  }
}

/** Utenti coinvolti in un evento (di cui risolvere nome/ID Discord). */
function involvedUserIds(event: NotificationEvent): string[] {
  switch (event.type) {
    case "task_assigned":
      return [event.assignedToUserId, event.assignedByUserId];
    case "calendar_event_participants":
      return [...event.participantUserIds, event.createdByUserId];
    case "call_proposal_created":
    case "call_proposal_confirmed":
    case "call_proposal_declined":
    case "call_proposal_external_selected":
      return [...event.invitedUserIds, event.createdByUserId];
    case "mention":
      return [...event.mentionedUserIds, ...(event.actorUserId ? [event.actorUserId] : [])];
    case "task_comment":
      return [event.assignedToUserId, event.authorUserId];
    case "task_stale":
      return event.assignedToUserId ? [event.assignedToUserId] : [];
    case "file_share_submission_received":
      return event.recipientUserIds;
    case "activity_reminder":
      return [event.ownerUserId];
    case "lead_form_received":
      return [];
  }
}

/** Tag Discord se l'utente ha un ID configurato, altrimenti il nome semplice. */
function mention(profile: UserNotificationProfile | undefined, fallback = "utente"): string {
  if (!profile) return fallback;
  return profile.discordUserId ? `<@${profile.discordUserId}>` : profile.name;
}

function buildMessage(
  event: NotificationEvent,
  profiles: Map<string, UserNotificationProfile>,
): string {
  switch (event.type) {
    case "task_assigned": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      const assignee = mention(profiles.get(event.assignedToUserId));
      const assigner = profiles.get(event.assignedByUserId)?.name ?? "utente";
      return `📋 **${label}** assegnato a ${assignee} (da ${assigner})\n${event.taskUrl}`;
    }
    case "calendar_event_participants": {
      const when = formatRome(event.startAt, {
        weekday: "short",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      const attendees = event.participantUserIds
        .map((id) => mention(profiles.get(id)))
        .join(", ");
      const creator = profiles.get(event.createdByUserId)?.name ?? "utente";
      return `📅 **${event.eventTitle}** — ${when} — ${attendees} (da ${creator})\n${event.eventUrl}`;
    }
    case "call_proposal_created": {
      const creator = profiles.get(event.createdByUserId)?.name ?? "utente";
      return `🗓️ Nuova proposta di call: **${event.proposalTitle}** (da ${creator}) — dai la tua disponibilità\n${event.proposalUrl}`;
    }
    case "call_proposal_confirmed": {
      const when = formatRome(event.confirmedStartAt, {
        weekday: "short",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      return `✅ Call confermata: **${event.proposalTitle}** — ${when}\n${event.proposalUrl}`;
    }
    case "call_proposal_declined": {
      return `⚠️ Nessuno degli orari proposti va bene per **${event.proposalTitle}** — proponi nuovi orari\n${event.proposalUrl}`;
    }
    case "call_proposal_external_selected": {
      return `📬 Il destinatario ha indicato le sue disponibilità per **${event.proposalTitle}** — conferma un orario\n${event.proposalUrl}`;
    }
    // Rami non raggiungibili in pratica: isEventEnabled ritorna sempre false
    // per questi tre tipi (in-app only), ma servono per l'esaustività del
    // giro sull'union NotificationEvent.
    case "mention": {
      return `👤 Nuova mention in **${event.entityLabel}**\n${event.url}`;
    }
    case "task_comment": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      return `💬 Nuovo commento su **${label}**\n${event.taskUrl}`;
    }
    case "task_stale": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      const who = event.assignedToUserId ? ` ${mention(profiles.get(event.assignedToUserId))},` : "";
      return `⏳${who} **${label}** è fermo da tempo — conferma che è ancora in corso o aggiorna la kanban\n${event.taskUrl}`;
    }
    case "file_share_submission_received": {
      return `📥 **${event.uploaderName}** ha inviato ${event.fileCount} file su **${event.shareTitle}**\n${event.inboxUrl}`;
    }
    case "activity_reminder": {
      return `⏰ Promemoria: **${event.activityTitle}**\n${event.url}`;
    }
    case "lead_form_received": {
      return `🧲 Nuovo lead dal form di **${event.source}**: **${event.leadName}**\n${event.leadUrl}`;
    }
  }
}

/**
 * Invia una notifica Discord per l'evento dato, se abilitata nelle
 * impostazioni. Best-effort: non lancia mai (come writeAuditLog), così un
 * webhook lento o rotto non fa fallire l'operazione che l'ha generata.
 */
export async function notifyDiscord(event: NotificationEvent): Promise<void> {
  try {
    const settings = await settingsRepo.getOrCreate();
    if (!settings.discordWebhookUrl || !isEventEnabled(settings, event)) return;

    const userIds = [...new Set(involvedUserIds(event))];
    const rows = await userRepo.findNotificationProfiles(userIds);
    const profiles = new Map(rows.map((r) => [r.id, r]));
    const content = buildMessage(event, profiles);

    await fetch(settings.discordWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[notifications] invio Discord fallito:", error);
  }
}

/**
 * Da URL assoluto (come portato dagli eventi, vedi src/lib/app-url.ts) a
 * percorso relativo (path + query + hash) — le righe Notification sono
 * sempre relative (vedi Notification.url in prisma/schema.prisma). Se
 * l'input è già relativo, invariato. Se non è un URL valido, ritornato
 * così com'è (difensivo: meglio una riga con url "sporco" che un throw che
 * blocca notifyUsers).
 */
export function relativeAppPath(url: string): string {
  if (url.startsWith("/")) return url;
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

/** Destinatari in-app per tipo di evento (vedi piano: regole destinatari per tipo). */
function inAppRecipients(event: NotificationEvent): string[] {
  switch (event.type) {
    case "task_assigned":
      return [event.assignedToUserId];
    case "calendar_event_participants":
      return event.participantUserIds;
    case "call_proposal_created":
      return event.invitedUserIds;
    case "call_proposal_confirmed":
    case "call_proposal_declined":
    case "call_proposal_external_selected":
      return [...event.invitedUserIds, event.createdByUserId];
    case "mention":
      return event.mentionedUserIds;
    case "task_comment":
      return [event.assignedToUserId];
    case "task_stale":
      return event.assignedToUserId ? [event.assignedToUserId] : [];
    case "file_share_submission_received":
      return event.recipientUserIds;
    case "activity_reminder":
      return [event.ownerUserId];
    // Solo Discord: nessuna riga in-app.
    case "lead_form_received":
      return [];
  }
}

/** Chi ha generato l'evento (per Notification.actorId e per risolverne il nome nel titolo). */
function actorIdFor(event: NotificationEvent): string | null {
  switch (event.type) {
    case "task_assigned":
      return event.assignedByUserId;
    case "calendar_event_participants":
    case "call_proposal_created":
    case "call_proposal_confirmed":
    case "call_proposal_declined":
    case "call_proposal_external_selected":
      return event.createdByUserId;
    case "mention":
      return event.actorUserId;
    case "task_comment":
      return event.authorUserId;
    // Generato dal sweep lazy (task.service.ts), non da un utente: nessun attore.
    case "task_stale":
    // Emesso da un esterno (link pubblico): nessun utente a cui attribuirlo.
    case "file_share_submission_received":
    // Promemoria dal cron: nessun attore.
    case "activity_reminder":
    // Inviato da un esterno via form: nessun utente a cui attribuirlo.
    case "lead_form_received":
      return null;
  }
}

interface InAppTarget {
  type: NotificationType;
  title: string;
  snippet: string | null;
  url: string;
  entityType: string;
  entityId: string;
}

/**
 * Titolo (italiano, già formattato) + target della riga in-app per un
 * evento. `actorName` è già risolto dal chiamante (notifyUsers), non
 * rifacciamo la query qui. Nota: `calendar_event_participants` (nome
 * dell'evento Discord esistente) produce righe di tipo
 * `calendar_event_added` (nome più chiaro lato campanella/DB, vedi
 * NotificationType in prisma/schema.prisma) — unico caso di rinomina.
 */
function buildInAppTarget(event: NotificationEvent, actorName: string | null): InAppTarget {
  const who = actorName ?? "Qualcuno";
  switch (event.type) {
    case "task_assigned": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      return {
        type: "task_assigned",
        title: `${who} ti ha assegnato il task «${label}»`,
        snippet: null,
        url: event.taskUrl,
        entityType: "task",
        entityId: event.taskId,
      };
    }
    case "calendar_event_participants": {
      return {
        type: "calendar_event_added",
        title: `${who} ti ha aggiunto all'evento «${event.eventTitle}»`,
        snippet: null,
        url: event.eventUrl,
        entityType: "calendar_event",
        entityId: event.eventId,
      };
    }
    case "call_proposal_created": {
      return {
        type: "call_proposal_created",
        title: `${who} ha proposto una call: «${event.proposalTitle}»`,
        snippet: null,
        url: event.proposalUrl,
        entityType: "call_proposal",
        entityId: event.proposalId,
      };
    }
    case "call_proposal_confirmed": {
      const when = formatRome(event.confirmedStartAt, {
        weekday: "short",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      return {
        type: "call_proposal_confirmed",
        title: `Call confermata: «${event.proposalTitle}» — ${when}`,
        snippet: null,
        url: event.proposalUrl,
        entityType: "call_proposal",
        entityId: event.proposalId,
      };
    }
    case "call_proposal_declined": {
      return {
        type: "call_proposal_declined",
        title: `Nessun orario disponibile per «${event.proposalTitle}»`,
        snippet: null,
        url: event.proposalUrl,
        entityType: "call_proposal",
        entityId: event.proposalId,
      };
    }
    case "call_proposal_external_selected": {
      return {
        type: "call_proposal_external_selected",
        title: `Il destinatario ha risposto alla proposta «${event.proposalTitle}»`,
        snippet: null,
        url: event.proposalUrl,
        entityType: "call_proposal",
        entityId: event.proposalId,
      };
    }
    case "mention": {
      const title = actorName
        ? `«${actorName}» ti ha menzionato in «${event.entityLabel}»`
        : `Sei stato menzionato in «${event.entityLabel}»`;
      return {
        type: "mention",
        title,
        snippet: null,
        url: event.url,
        entityType: event.entityType,
        entityId: event.entityId,
      };
    }
    case "task_comment": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      return {
        type: "task_comment",
        title: `${who} ha commentato «${label}»`,
        snippet: event.snippet,
        url: event.taskUrl,
        entityType: "task",
        entityId: event.taskId,
      };
    }
    case "task_stale": {
      const label = event.taskCode ? `${event.taskCode} — ${event.taskTitle}` : event.taskTitle;
      return {
        type: "task_stale",
        title: `Il task «${label}» è fermo da tempo — controllalo`,
        snippet: null,
        url: event.taskUrl,
        entityType: "task",
        entityId: event.taskId,
      };
    }
    case "file_share_submission_received": {
      return {
        type: "file_share_submission_received",
        // "file" è invariante in italiano: nessuna pluralizzazione necessaria.
        title: `«${event.uploaderName}» ha inviato ${event.fileCount} file — «${event.shareTitle}»`,
        snippet: event.snippet,
        url: event.inboxUrl,
        entityType: "file_share_submission",
        entityId: event.submissionId,
      };
    }
    case "activity_reminder": {
      const when = event.dueAt
        ? ` — ${formatRome(event.dueAt, event.allDay ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
        : "";
      return {
        type: "activity_reminder",
        title: `Promemoria: «${event.activityTitle}»${when}`,
        snippet: null,
        url: event.url,
        entityType: "activity",
        entityId: event.activityId,
      };
    }
    // Irraggiungibile: inAppRecipients è vuoto, notifyUsers non arriva qui.
    case "lead_form_received":
      throw new Error("lead_form_received è solo Discord");
  }
}

/**
 * API unica di emissione di una notifica: scrive le righe in-app (dedup,
 * vedi createNotificationsDeduped), pubblica il bump SSE per-utente
 * (`userTopic`) per ogni destinatario effettivamente inserito, e infine
 * chiama `notifyDiscord` (invariato). Best-effort totale: non lancia mai,
 * stessa dottrina di `notifyDiscord`/`writeAuditLog` — un guaio nella
 * scrittura delle righe in-app non deve impedire l'invio della notifica
 * Discord (già di per sé best-effort) né far fallire l'operazione chiamante.
 *
 * `opts.actorId` esclude l'attore dai destinatari (es. chi assegna un task
 * a se stesso non riceve una notifica su se stesso).
 */
export async function notifyUsers(
  event: NotificationEvent,
  opts?: { actorId?: string },
): Promise<void> {
  try {
    const excludeId = opts?.actorId ?? null;
    const recipients = [...new Set(inAppRecipients(event))].filter((id) => id !== excludeId);

    if (recipients.length > 0) {
      const activeIds = await userRepo.filterActiveIds(recipients);

      if (activeIds.length > 0) {
        const actorEventId = actorIdFor(event);
        let actorName: string | null = null;
        if (actorEventId) {
          const [profile] = await userRepo.findNotificationProfiles([actorEventId]);
          actorName = profile?.name ?? null;
        }

        const target = buildInAppTarget(event, actorName);
        const rows: NotificationInsert[] = activeIds.map((userId) => ({
          userId,
          type: target.type,
          actorId: actorEventId,
          title: target.title,
          snippet: target.snippet,
          url: relativeAppPath(target.url),
          entityType: target.entityType,
          entityId: target.entityId,
        }));

        const insertedUserIds = await notificationRepo.insertMany(rows);
        await Promise.all(insertedUserIds.map((userId) => publishTopic(userTopic(userId))));
      }
    }
  } catch (error) {
    console.error("[notifications] righe in-app fallite:", error);
  }

  // Best-effort come publishTopic: non blocca il chiamante su un webhook lento.
  // Parte senza essere atteso, quindi può girare dopo la fine della richiesta:
  // l'azienda si cattura qui e si riapre per il webhook. Mai un throw: se non
  // si riesce a risalire all'azienda, Discord salta e le righe in-app restano.
  try {
    const organizationId = await currentOrganizationId();
    void withOrganization(organizationId, () => notifyDiscord(event));
  } catch (error) {
    console.error("[notifications] azienda non determinabile, Discord saltato:", error);
  }
}

/** Pagina di notifiche dell'utente corrente (più recenti prima). */
export async function listNotifications(
  actor: AuthUser,
  input: unknown,
): Promise<NotificationListResult> {
  requirePermission(canUseNotifications(actor));
  const { unreadOnly, page, pageSize } = listNotificationsSchema.parse(input ?? {});
  return notificationRepo.listForUser(actor.id, { unreadOnly, page, pageSize });
}

/** Numero di notifiche non lette dell'utente corrente (badge campanella). */
export async function unreadCount(actor: AuthUser): Promise<number> {
  requirePermission(canUseNotifications(actor));
  return notificationRepo.countUnread(actor.id);
}

/** Segna letta una notifica dell'utente corrente. Ritorna true se una riga è stata aggiornata. */
export async function markRead(actor: AuthUser, input: unknown): Promise<boolean> {
  requirePermission(canUseNotifications(actor));
  const { id } = markReadSchema.parse(input);
  return notificationRepo.markRead(actor.id, id);
}

/** Segna lette tutte le notifiche non lette dell'utente corrente. Ritorna il numero aggiornato. */
export async function markAllRead(actor: AuthUser): Promise<number> {
  requirePermission(canUseNotifications(actor));
  return notificationRepo.markAllRead(actor.id);
}
