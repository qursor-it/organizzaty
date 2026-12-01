import type { InvitationStatusView } from "@/modules/invitations/invitation.service";

export const INVITATION_STATUS_LABELS: Record<InvitationStatusView, string> = {
  pending: "In attesa",
  expired: "Scaduto",
  accepted: "Accettato",
  revoked: "Revocato",
};

/**
 * Il motivo breve che il servizio annota su un invito (`emailError`) in parole chiare. Sono codici
 * di rete (`ETIMEDOUT`), codici SMTP o frasi gia' italiane: quello che non si riconosce resta un
 * "errore di invio" generico, senza mostrare testo grezzo del server.
 */
export function describeEmailError(reason: string): string {
  const smtp = /^SMTP (\d{3})$/.exec(reason);
  if (smtp) return `il server di posta ha rifiutato il messaggio (codice ${smtp[1]})`;
  switch (reason) {
    case "ETIMEDOUT":
    case "ESOCKET":
    case "ECONNECTION":
      return "il server di posta non ha risposto in tempo";
    case "ECONNREFUSED":
    case "ENOTFOUND":
    case "EDNS":
      return "il server di posta non è raggiungibile";
    case "EAUTH":
      return "il server di posta ha rifiutato l'accesso";
    case "Invio email non configurato":
      return "l'invio delle email non è attivo";
    case "APP_URL non impostata":
      return "manca l'indirizzo dell'app sul server";
    default:
      return "errore durante l'invio";
  }
}
