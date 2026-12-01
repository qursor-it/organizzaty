import { formatRome } from "@/lib/datetime";
import { formatBytes } from "@/lib/format-size";
import type { Tone } from "@/lib/status-badge";
import type { AccessState } from "@/modules/subscriptions/subscription.state";

export const STATE_LABELS: Record<AccessState, string> = {
  trial: "In prova",
  active: "Attiva",
  locked: "Bloccata",
  suspended: "Sospesa",
  deleting: "In cancellazione",
};

/** Stato salvato dell'abbonamento: l'enum del database, in italiano. */
export function savedStatusLabel(status: string): string {
  return (STATE_LABELS as Record<string, string>)[status] ?? status;
}

const SOURCE_LABELS: Record<string, string> = {
  manual: "Inserita a mano",
  provider: "Dal gestore dei pagamenti",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

const SIGNUP_SOURCE_LABELS: Record<string, string> = {
  platform: "Pannello",
  self_registration: "Registrazione",
};

/** Come e' nata l'azienda, in italiano. */
export function signupSourceLabel(source: string): string {
  return SIGNUP_SOURCE_LABELS[source] ?? source;
}

export const STATE_ORDER: AccessState[] = ["trial", "active", "locked", "suspended", "deleting"];

export function formatDate(date: Date | null): string {
  return date ? formatRome(date, { day: "2-digit", month: "2-digit", year: "numeric" }) : "-";
}

export function formatDateTime(date: Date | null): string {
  return date
    ? formatRome(date, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "-";
}

/** "usato / limite", con "illimitato" quando non c'e' tetto. */
function formatUsage(used: string, limit: string | null): string {
  return `${used} / ${limit ?? "illimitato"}`;
}

export function formatStorage(used: number, limit: number | null): string {
  return formatUsage(formatBytes(used), limit === null ? null : formatBytes(limit));
}

export function formatSeats(used: number, limit: number | null): string {
  return formatUsage(String(used), limit === null ? null : String(limit));
}

/** Nomi italiani delle azioni del registro di piattaforma; quelle sconosciute restano col nome grezzo. */
export const ACTION_LABELS: Record<string, string> = {
  "subscription.plan_changed": "Fascia dell'azienda cambiata",
  "subscription.trial_extended": "Prova prorogata",
  "subscription.activated": "Abbonamento attivato",
  "subscription.suspended": "Azienda sospesa",
  "subscription.reactivated": "Azienda riattivata",
  "subscription.note_changed": "Nota interna modificata",
  "subscription.overrides_changed": "Limiti e moduli dell'azienda modificati",
  "subscription.status_changed": "Stato dell'abbonamento modificato",
  "plan.changed": "Fascia modificata",
  "plan.limits_changed": "Limiti della fascia modificati",
  "plan.modules_changed": "Moduli della fascia modificati",
  "platform_settings.changed": "Impostazioni di piattaforma modificate",
  "platform_settings.default_plan_changed": "Fascia di prova cambiata",
  "registration.opened": "Registrazione aperta",
  "registration.closed": "Registrazione chiusa",
  "registration.legal_changed": "Testi legali della registrazione modificati",
  "registration.cap_changed": "Tetto giornaliero della registrazione modificato",
  "organization.deletion_requested": "Cancellazione dell'azienda richiesta dall'owner",
  "organization.deletion_started": "Cancellazione dell'azienda avviata dalla piattaforma",
  "organization.deletion_cancelled": "Cancellazione dell'azienda annullata",
  "deletion.settings_changed": "Impostazioni delle cancellazioni modificate",
  "registration.cap_reached": "Tetto giornaliero delle registrazioni raggiunto",
  "registration.requests_cap_reached": "Contatore giornaliero delle richieste di registrazione esaurito",
  "organization.created": "Azienda creata",
  "organization.self_registered": "Azienda registrata da sola",
  "invitation.issued": "Invito all'owner emesso",
  "invitation.resent": "Invito all'owner rinviato",
  "invitation.revoked": "Invito all'owner revocato",
  "support.access_enabled": "Accesso del supporto acceso",
  "support.access_disabled": "Accesso del supporto spento",
  "support.session_started": "Ingresso del supporto",
  "support.session_ended": "Uscita del supporto",
  "totp.reset": "Secondo fattore azzerato",
  "platform_admin.granted": "Amministratore della piattaforma aggiunto",
  "platform_admin.revoked": "Amministratore della piattaforma revocato",
};

/** Tono del chip dell'azione nel registro; quelle non elencate restano neutre. */
export const ACTION_TONES: Record<string, Tone> = {
  "subscription.suspended": "danger",
  "invitation.revoked": "danger",
  "subscription.reactivated": "success",
  "subscription.activated": "success",
  "organization.created": "success",
  "organization.self_registered": "success",
  "invitation.issued": "success",
  "support.access_enabled": "success",
  "support.access_disabled": "danger",
  "support.session_started": "warning",
  "platform_admin.granted": "success",
  "platform_admin.revoked": "danger",
  "totp.reset": "warning",
  "subscription.trial_extended": "warning",
  "subscription.status_changed": "warning",
  "registration.opened": "warning",
  "registration.closed": "danger",
  "registration.legal_changed": "info",
  "registration.cap_changed": "info",
  "organization.deletion_requested": "danger",
  "organization.deletion_started": "danger",
  "organization.deletion_cancelled": "info",
  "deletion.settings_changed": "warning",
  "registration.cap_reached": "warning",
  "registration.requests_cap_reached": "warning",
  "plan.changed": "info",
  "plan.limits_changed": "info",
  "plan.modules_changed": "info",
  "platform_settings.changed": "info",
  "platform_settings.default_plan_changed": "info",
};

export function actionTone(action: string): Tone {
  return ACTION_TONES[action] ?? "neutral";
}

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}
