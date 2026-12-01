import { ACTION_LABELS, type PlatformAuditAction } from "@/modules/platform/platform-audit-actions";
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
  return Object.hasOwn(ACTION_LABELS, action) ? ACTION_LABELS[action as PlatformAuditAction] : action;
}
