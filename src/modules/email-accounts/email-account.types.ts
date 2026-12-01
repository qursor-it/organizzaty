import type { z } from "zod";
import type {
  createEmailAccountSchema,
  emailInboxQuerySchema,
  sendEmailSchema,
  updateEmailAccountSchema,
} from "./email-account.schema";
import type { EntitySuggestion } from "./email-match";

export type CreateEmailAccountInput = z.infer<typeof createEmailAccountSchema>;
export type UpdateEmailAccountInput = z.infer<typeof updateEmailAccountSchema>;
export type SendEmailInput = z.infer<typeof sendEmailSchema>;
export type EmailInboxQuery = z.infer<typeof emailInboxQuerySchema>;
export type { EntitySuggestion };

export interface EmailAccountData {
  id: string;
  userId: string;
  label: string;
  emailAddress: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  syncEnabled: boolean;
  lastSyncAt: Date | null;
  createdAt: Date;
}

export interface SyncResult {
  accountId: string;
  emailAddress: string;
  newEmails: number;
  matched: number;
  unmatched: number;
  errors: string[];
}

/**
 * Stato della sincronizzazione di un account, per il badge del pannello:
 * `stale` = sync attiva ma ferma da più di `SYNC_STALE_AFTER_MS` (anche una
 * sync fallita non avanza `lastSyncAt`, quindi finisce qui).
 */
export type EmailSyncStatus = "ok" | "stale" | "never" | "disabled";

export interface EmailAccountOverview extends EmailAccountData {
  emailCount: number;
  syncStatus: EmailSyncStatus;
}

/** Riga della casella: niente corpo, solo l'anteprima. */
export interface EmailListItem {
  id: string;
  direction: "inbound" | "outbound" | "internal";
  subject: string | null;
  fromAddress: string | null;
  fromName: string | null;
  toAddresses: string | null;
  occurredAt: Date;
  clientId: string | null;
  clientName: string | null;
  leadId: string | null;
  leadName: string | null;
  snippet: string;
  /** Account dell'utente da cui passa l'email (mittente o destinatario). */
  accountId: string | null;
  /** Primo indirizzo fuori dagli account dell'utente: a chi si risponde. */
  counterpart: string | null;
  /**
   * Indirizzo che si collega a un cliente o lead: come `counterpart`, ma
   * esclusi i colleghi (dominio interno). `null` per le email fra colleghi.
   */
  linkCandidate: string | null;
}

export interface EmailInbox {
  items: EmailListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Email da collegare nella casella (per il contatore del filtro). */
  unmatchedTotal: number;
  /** Proposta di collegamento per le email senza match, per id. */
  suggestions: Record<string, EntitySuggestion>;
}

export interface EmailDetail extends EmailListItem {
  body: string;
}

export interface LinkEmailResult {
  /** Email collegate: quella aperta più le altre della stessa controparte. */
  linked: number;
  entityName: string | null;
  /** L'indirizzo è stato aggiunto ai contatti del cliente o del lead. */
  contactAdded: boolean;
}
