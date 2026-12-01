import { formatDays, render, safeHeader, type Rendered } from "./layout";

export function renderSubscriptionWarning(i: {
  name: string;
  organizationName: string;
  kind: "trial" | "deletion";
  daysLeft: 7 | 3 | 1;
  /** `members`: chi non gestisce il piano (solo per `deletion`). */
  audience?: "owners" | "members";
  /** `request`: cancellazione chiesta dall'owner o dalla piattaforma, con la data (gg/mm/aaaa); `locked` (default): azienda bloccata da tempo. */
  reason?: "locked" | "request";
  dateLabel?: string;
  /** Solo `request`: falso per le richieste della piattaforma (niente "come richiesto"). */
  requestedByOwner?: boolean;
  url: string;
}): Rendered {
  const name = safeHeader(i.name);
  const org = safeHeader(i.organizationName);
  const days = formatDays(i.daysLeft);
  if (i.kind === "trial") {
    return render(`La prova di ${org} finisce tra ${days}`, {
      heading: `Ciao ${name}, la prova sta per finire`,
      paragraphs: [
        `La prova di ${org} su Organizzaty finisce tra ${days}.`,
        "Per continuare a lavorare scegli un piano dalla pagina dell'abbonamento.",
      ],
      button: { label: "Scegli un piano", url: i.url },
      footnotes: ["Se non te lo aspettavi, ignora questa email."],
    });
  }
  if (i.audience === "members") {
    return render(`${org} verrà cancellata tra ${days}`, {
      heading: `Ciao ${name}, l'azienda sta per essere cancellata`,
      paragraphs: [
        `${org} su Organizzaty verrà cancellata tra ${days}.`,
        "Scarica i tuoi dati personali: puoi lasciare l'azienda prima della cancellazione.",
      ],
      button: { label: "Scarica i tuoi dati", url: i.url },
      footnotes: ["La decisione spetta al titolare dell'azienda."],
    });
  }
  if (i.reason === "request") {
    const on = i.dateLabel ? `il ${i.dateLabel}` : `tra ${days}`;
    return render(`${org} verrà cancellata ${on}`, {
      heading: `Ciao ${name}, la cancellazione dell'azienda è vicina`,
      paragraphs: [
        `${org} su Organizzaty verrà cancellata ${on}${i.requestedByOwner === false ? "" : ", come richiesto"}.`,
        "Per annullare la cancellazione o scaricare i dati apri la pagina dedicata.",
      ],
      button: { label: "Annulla o scarica i dati", url: i.url },
      footnotes: ["Dopo la cancellazione i dati non si recuperano."],
    });
  }
  return render(`I dati di ${org} verranno eliminati tra ${days}`, {
    heading: `Ciao ${name}, i dati stanno per essere eliminati`,
    paragraphs: [
      `I dati di ${org} su Organizzaty verranno eliminati tra ${days}.`,
      "Per evitarlo scegli un piano dalla pagina dell'abbonamento.",
    ],
    button: { label: "Scegli un piano", url: i.url },
    footnotes: ["Se non te lo aspettavi, ignora questa email."],
  });
}
