import { render, safeHeader, type Rendered } from "./layout";

export type SecurityNoticeKind =
  | "totp_enabled"
  | "recovery_regenerated"
  | "password_changed"
  | "totp_disabled"
  | "totp_reset";

const TEXTS: Record<SecurityNoticeKind, { subject: string; heading: string; what: string; advice: string }> = {
  totp_enabled: {
    subject: "Secondo fattore attivato su Organizzaty",
    heading: "Secondo fattore attivato",
    what: "è stato attivato il codice a due passi sul tuo accesso a Organizzaty",
    advice: "Se non sei stato tu, cambia subito la password e avvisa chi gestisce la piattaforma.",
  },
  recovery_regenerated: {
    subject: "Codici di recupero rigenerati su Organizzaty",
    heading: "Codici di recupero rigenerati",
    what: "sono stati rigenerati i codici di recupero del tuo accesso a Organizzaty: i vecchi non valgono più",
    advice: "Se non sei stato tu, cambia subito la password e avvisa chi gestisce la piattaforma.",
  },
  password_changed: {
    subject: "La tua password di Organizzaty è stata cambiata",
    heading: "La tua password è stata cambiata",
    what: "è stata cambiata la password del tuo accesso a Organizzaty",
    advice: "Se non sei stato tu, reimposta subito la password dalla pagina di accesso e avvisa il tuo amministratore.",
  },
  totp_disabled: {
    subject: "Codice a due passaggi disattivato su Organizzaty",
    heading: "Codice a due passaggi disattivato",
    what: "il codice a due passaggi del tuo accesso a Organizzaty è stato disattivato: da ora entri con la sola password",
    advice: "Se non sei stato tu, cambia subito la password e avvisa chi gestisce la piattaforma.",
  },
  totp_reset: {
    subject: "Codice a due passaggi azzerato su Organizzaty",
    heading: "Codice a due passaggi azzerato",
    what: "il codice a due passaggi del tuo accesso a Organizzaty è stato azzerato dal supporto di Organizzaty: da ora entri con la sola password e puoi riattivarlo dal Profilo",
    advice: "Se non lo avevi chiesto, cambia subito la password e avvisa il tuo amministratore.",
  },
};

/** "12 ottobre 2026, 10:30" nell'ora italiana. */
function formatWhen(when: Date): string {
  return new Intl.DateTimeFormat("it-IT", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Rome",
  }).format(when);
}

/** Testo fisso: solo l'azione, la data e cosa fare se non è stato l'interessato. Nessun altro dato. */
export function renderSecurityNotice(i: { name: string; kind: SecurityNoticeKind; when: Date }): Rendered {
  const t = TEXTS[i.kind];
  return render(t.subject, {
    heading: `Ciao ${safeHeader(i.name)}, ${t.heading.toLowerCase()}`,
    paragraphs: [`Il ${formatWhen(i.when)} ${t.what}.`],
    footnotes: [t.advice],
  });
}
