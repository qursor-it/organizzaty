import type { z } from "zod";
import type { NotificationType } from "@/generated/prisma/client";
import type { listNotificationsSchema, markReadSchema } from "./notification.schema";

export interface TaskAssignedEvent {
  type: "task_assigned";
  taskId: string;
  taskTitle: string;
  taskCode: string | null;
  /** URL assoluto alla pagina di dettaglio del task (vedi src/lib/app-url.ts). */
  taskUrl: string;
  assignedToUserId: string;
  assignedByUserId: string;
}

export interface CalendarEventParticipantsEvent {
  type: "calendar_event_participants";
  eventId: string;
  eventTitle: string;
  startAt: Date;
  /** URL assoluto al calendario con l'evento aperto (vedi src/lib/app-url.ts). */
  eventUrl: string;
  /** Solo i partecipanti da notificare (es. appena aggiunti in un update, non tutti). */
  participantUserIds: string[];
  createdByUserId: string;
}

export interface CallProposalCreatedEvent {
  type: "call_proposal_created";
  proposalId: string;
  proposalTitle: string;
  /** URL assoluto alla pagina di dettaglio/voto (vedi src/lib/app-url.ts). */
  proposalUrl: string;
  invitedUserIds: string[];
  createdByUserId: string;
}

export interface CallProposalConfirmedEvent {
  type: "call_proposal_confirmed";
  proposalId: string;
  proposalTitle: string;
  confirmedStartAt: Date;
  proposalUrl: string;
  invitedUserIds: string[];
  createdByUserId: string;
}

export interface CallProposalDeclinedEvent {
  type: "call_proposal_declined";
  proposalId: string;
  proposalTitle: string;
  proposalUrl: string;
  invitedUserIds: string[];
  createdByUserId: string;
}

/**
 * Il destinatario esterno ha indicato gli orari che gli vanno bene. È la
 * controparte positiva di `call_proposal_declined`: senza, chi ha mandato il
 * link non scopre mai che è arrivata una risposta.
 */
export interface CallProposalExternalSelectedEvent {
  type: "call_proposal_external_selected";
  proposalId: string;
  proposalTitle: string;
  proposalUrl: string;
  invitedUserIds: string[];
  createdByUserId: string;
}

/** Qualcuno è stato menzionato (@Nome) in un campo rich-text (commento, nota, ecc.). */
export interface MentionEvent {
  type: "mention";
  /** Entità che ospita il testo menzionato ("task" | "note" | "project" | …). */
  entityType: string;
  entityId: string;
  /** Etichetta leggibile dell'entità per il titolo (es. titolo task/nota). */
  entityLabel: string;
  /** URL assoluto alla entità/anchor menzionato (vedi src/lib/app-url.ts). */
  url: string;
  mentionedUserIds: string[];
  /** Chi ha scritto la mention; null se non attribuibile (mention collaborative con più editor). */
  actorUserId: string | null;
}

/**
 * Task in uno stato aperto (non chiuso) fermo da troppo tempo — generato dal
 * sweep lazy `sweepStaleTaskReminders` (task.service.ts), non da un'azione
 * utente. Cadenza a backoff Fibonacci, vedi Task.staleReminderStep.
 */
export interface TaskStaleEvent {
  type: "task_stale";
  taskId: string;
  taskTitle: string;
  taskCode: string | null;
  /** URL assoluto alla pagina di dettaglio del task (vedi src/lib/app-url.ts). */
  taskUrl: string;
  assignedToUserId: string | null;
}

/** Commento aggiunto su un task assegnato a qualcun altro (senza mention diretta). */
export interface TaskCommentEvent {
  type: "task_comment";
  taskId: string;
  taskTitle: string;
  taskCode: string | null;
  /** URL assoluto al task, con anchor al commento (vedi src/lib/app-url.ts). */
  taskUrl: string;
  commentId: string;
  /** Estratto plain-text del commento (vedi htmlToSnippet in src/lib/mentions.ts). */
  snippet: string;
  assignedToUserId: string;
  authorUserId: string;
}

/**
 * Un esterno ha completato un invio su una condivisione di tipo upload.
 * In-app only (mai Discord): l'emittente non è un utente, quindi l'evento non
 * ha attore e i destinatari sono calcolati dal chiamante.
 */
export interface FileShareSubmissionReceivedEvent {
  type: "file_share_submission_received";
  submissionId: string;
  shareId: string;
  shareTitle: string;
  /** Nome dichiarato dall'esterno che ha caricato i file. */
  uploaderName: string;
  fileCount: number;
  /** Estratto del messaggio dell'uploader, o null. */
  snippet: string | null;
  /** URL assoluto all'inbox: appUrl("/dashboard/condivisioni?tab=ricevuti"). */
  inboxUrl: string;
  /** Utenti interni attivi da notificare (calcolati dal chiamante). */
  recipientUserIds: string[];
}

/**
 * Promemoria di un'attività personale (sezione Attività), dal cron. Solo
 * in-app: le attività sono private, il canale Discord è condiviso.
 */
export interface ActivityReminderEvent {
  type: "activity_reminder";
  activityId: string;
  activityTitle: string;
  /** Scadenza dell'attività, per il titolo della notifica (null = senza data). */
  dueAt: Date | null;
  allDay: boolean;
  /** URL assoluto alla sezione Attività con il dettaglio aperto. */
  url: string;
  ownerUserId: string;
}

/**
 * Lead creato dal form contatti di un sito (POST /api/v1/leads/intake). Solo
 * Discord: lo manda un esterno e non ha un destinatario interno naturale.
 */
export interface LeadFormReceivedEvent {
  type: "lead_form_received";
  leadId: string;
  leadName: string;
  /** Origine dichiarata dal sito (es. "qursor.it"). */
  source: string;
  /** URL assoluto al dettaglio del lead (vedi src/lib/app-url.ts). */
  leadUrl: string;
}

/**
 * Unione degli eventi notificabili. Per aggiungere un evento: un caso qui,
 * un ramo in `notification.service.ts` (isEventEnabled + involvedUserIds +
 * buildMessage + inAppRecipients + actorIdFor + buildInAppTarget), e — se deve finire
 * anche su Discord — una colonna `discordNotify<Evento>` in AppSettings
 * (prisma/schema.prisma) + il relativo checkbox in impostazioni.
 */
export type NotificationEvent =
  | TaskAssignedEvent
  | CalendarEventParticipantsEvent
  | CallProposalCreatedEvent
  | CallProposalConfirmedEvent
  | CallProposalDeclinedEvent
  | CallProposalExternalSelectedEvent
  | MentionEvent
  | TaskCommentEvent
  | TaskStaleEvent
  | FileShareSubmissionReceivedEvent
  | ActivityReminderEvent
  | LeadFormReceivedEvent;

export type ListNotificationsInput = z.infer<typeof listNotificationsSchema>;
export type MarkReadInput = z.infer<typeof markReadSchema>;

/** Riga di notifica in-app esposta alla UI (campanella). */
export interface NotificationData {
  id: string;
  type: NotificationType;
  actorId: string | null;
  /** Nome dell'attore risolto in batch (pattern comment.repository.listForEntity); null se actorId assente/non trovato. */
  actorName: string | null;
  title: string;
  snippet: string | null;
  url: string;
  readAt: Date | null;
  createdAt: Date;
}

/** Pagina di notifiche per un utente (vedi notification.repository.listForUser). */
export interface NotificationListResult {
  items: NotificationData[];
  total: number;
  page: number;
  pageSize: number;
}
