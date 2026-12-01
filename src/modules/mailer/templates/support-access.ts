import { render, safeHeader, type Rendered } from "./layout";

/** "12 ottobre 2026, 10:30" nell'ora italiana. */
function formatWhen(when: Date): string {
  return new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Rome" }).format(when);
}

/**
 * Avviso agli owner quando cambia il consenso all'accesso del supporto. Testo fisso: chi, fino a
 * quando, cosa fare se non e' stato voluto. Nessun link e nessun dato dell'azienda.
 */
export function renderSupportAccess(i: {
  name: string;
  organizationName: string;
  kind: "granted" | "revoked" | "entered";
  byName: string;
  expiresAt: Date;
  /** Il motivo scritto da chi e' entrato (solo per `entered`). */
  reason?: string;
}): Rendered {
  const name = safeHeader(i.name);
  const org = safeHeader(i.organizationName);
  const by = safeHeader(i.byName);
  if (i.kind === "entered") {
    const reason = i.reason ? safeHeader(i.reason) : "";
    return render(`Un operatore del supporto è entrato su ${org}`, {
      heading: `Ciao ${name}, un operatore del supporto è entrato`,
      paragraphs: [
        `Un operatore del supporto di Organizzaty (${by}) è entrato in sola lettura nei dati di ${org}.`,
        ...(reason ? [`Motivo indicato: ${reason}.`] : []),
        `Non può modificare niente. L'ingresso resta scritto nel registro delle attività; l'accesso vale fino al ${formatWhen(i.expiresAt)}, o fino a quando lo revochi dalle Impostazioni.`,
      ],
      footnotes: ["Se non lo aspettavi, revoca subito l'accesso dalle Impostazioni e cambia la password."],
    });
  }
  if (i.kind === "granted") {
    return render(`Accesso del supporto attivato su ${org}`, {
      heading: `Ciao ${name}, l'accesso del supporto è stato attivato`,
      paragraphs: [
        `L'accesso del supporto di Organizzaty ai dati di ${org} è stato attivato fino al ${formatWhen(i.expiresAt)} da ${by}.`,
        "Il supporto può entrare solo in sola lettura e ogni ingresso resta scritto nel registro delle attività. Puoi revocare l'accesso in qualsiasi momento dalle Impostazioni.",
      ],
      footnotes: ["Se non lo aspettavi, revoca subito l'accesso dalle Impostazioni e cambia la password."],
    });
  }
  return render(`Accesso del supporto revocato su ${org}`, {
    heading: `Ciao ${name}, l'accesso del supporto è stato revocato`,
    paragraphs: [`L'accesso del supporto di Organizzaty ai dati di ${org} è stato revocato da ${by}. Da questo momento non vale più.`],
    footnotes: ["Se non lo aspettavi, avvisa gli altri owner dell'azienda."],
  });
}
