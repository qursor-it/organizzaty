import { formatMinutes, render, safeHeader, type Rendered } from "./layout";

/** "12 ottobre 2026" nell'ora italiana. */
function formatDate(when: Date): string {
  return new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeZone: "Europe/Rome" }).format(when);
}

export type DeletionMail =
  | { kind: "requested"; audience: "owner" | "member"; origin?: "owner" | "platform"; scheduledFor: Date | null; url: string }
  | { kind: "cancelled"; url: string }
  | { kind: "started" }
  | { kind: "finished" }
  | { kind: "member_left_owner"; memberName: string; assignedTasks: number; draftQuotes: number; accountErased?: boolean }
  | { kind: "member_left_self"; accountErased?: boolean };

/**
 * Email della cancellazione di un'azienda (C2). Dell'azienda compare solo il nome; della cancellazione solo la data.
 * `scheduledFor` nullo = la data non si cita (esecuzione spenta). L'annullo e l'esportazione stanno nella pagina di blocco.
 */
export function renderDeletion(i: DeletionMail & { name: string; organizationName: string }): Rendered {
  const name = safeHeader(i.name);
  const org = safeHeader(i.organizationName);
  if (i.kind === "requested") {
    const when = i.scheduledFor ? `il ${formatDate(i.scheduledFor)}` : "a una data da confermare";
    if (i.audience === "owner") {
      return render(`${org} sarà cancellata`, {
        heading: `Ciao ${name}, è stata chiesta la cancellazione dell'azienda`,
        paragraphs: [
          `${org} su Organizzaty verrà cancellata ${when}. Fino ad allora i dati ci sono.`,
          "Dalla pagina puoi annullare la cancellazione oppure esportare i dati.",
        ],
        button: { label: "Annulla la cancellazione", url: i.url },
        secondaryLink: { label: "Esporta i dati", url: i.url },
        footnotes: [
          i.origin === "platform"
            ? "La cancellazione è stata avviata dall'assistenza di Organizzaty: se non te lo aspettavi, contatta l'assistenza o annullala dalla pagina."
            : "Se non te lo aspettavi, annulla la cancellazione e cambia la password.",
        ],
      });
    }
    return render(`${org} sarà cancellata`, {
      heading: `Ciao ${name}, l'azienda verrà cancellata`,
      paragraphs: [
        `${org} su Organizzaty verrà cancellata ${when}.`,
        "Puoi scaricare i tuoi dati personali e, se vuoi, lasciare l'azienda prima di quella data.",
      ],
      button: { label: "Scarica i tuoi dati", url: i.url },
      footnotes: ["La decisione spetta al titolare dell'azienda."],
    });
  }
  if (i.kind === "cancelled") {
    return render(`La cancellazione di ${org} è stata annullata`, {
      heading: `Ciao ${name}, la cancellazione è annullata`,
      paragraphs: [`La cancellazione di ${org} su Organizzaty è stata annullata. I dati restano dove sono.`],
      button: { label: "Apri Organizzaty", url: i.url },
      footnotes: [],
    });
  }
  if (i.kind === "started") {
    return render(`La cancellazione di ${org} è iniziata`, {
      heading: `Ciao ${name}, la cancellazione è iniziata`,
      paragraphs: [`La cancellazione di ${org} su Organizzaty è iniziata e non si può più annullare.`],
      footnotes: [],
    });
  }
  if (i.kind === "member_left_owner") {
    const who = safeHeader(i.memberName);
    return render(`${who} ha lasciato ${org}`, {
      heading: `Ciao ${name}, un membro ha lasciato l'azienda`,
      paragraphs: [
        i.accountErased === false
          ? `${who} ha lasciato ${org} su Organizzaty. Il suo account resta per le altre aziende a cui partecipa.`
          : `${who} ha lasciato ${org} su Organizzaty e il suo account è stato cancellato.`,
        `Task che aveva assegnati: ${i.assignedTasks}. Preventivi in bozza che aveva emesso: ${i.draftQuotes}.`,
        "Se serve, riassegna il lavoro che gli era affidato.",
      ],
      footnotes: [],
    });
  }
  if (i.kind === "member_left_self" && i.accountErased === false) {
    return render(`Hai lasciato ${org}`, {
      heading: `Ciao ${name}, hai lasciato l'azienda`,
      paragraphs: [
        `Hai lasciato ${org} su Organizzaty: i tuoi dati personali in quell'azienda sono stati cancellati o resi anonimi.`,
        "Il tuo account resta attivo per le altre aziende a cui partecipi.",
        "Se non sei stato tu, scrivi subito all'assistenza di Organizzaty.",
      ],
      footnotes: [],
    });
  }
  if (i.kind === "member_left_self") {
    return render(`Il tuo account è stato cancellato`, {
      heading: `Ciao ${name}, il tuo account è stato cancellato`,
      paragraphs: [
        `Hai lasciato ${org} su Organizzaty: i tuoi dati personali sono stati cancellati e non puoi più accedere con questo account.`,
        "Se non sei stato tu, scrivi subito all'assistenza di Organizzaty.",
      ],
      footnotes: [],
    });
  }
  return render(`${org} è stata cancellata`, {
    heading: `Ciao ${name}, la cancellazione è finita`,
    paragraphs: [`${org} e i suoi dati sono stati cancellati da Organizzaty.`],
    footnotes: [],
  });
}

export type AccountErasureMail =
  | { kind: "link"; url: string; expiresInMinutes: number }
  | { kind: "leave_company"; url: string }
  | { kind: "erased" };

/** Email della cancellazione dell'account di chi non ha aziende (C2): solo il nome di chi scrive, mai altri dati. */
export function renderAccountErasure(i: AccountErasureMail & { name: string }): Rendered {
  const name = safeHeader(i.name);
  if (i.kind === "link") {
    return render("Cancella il tuo account Organizzaty", {
      heading: `Ciao ${name}, conferma la cancellazione dell'account`,
      paragraphs: [
        "Abbiamo ricevuto la richiesta di cancellare il tuo account su Organizzaty. La cancellazione non si può annullare.",
        `Il link vale ${formatMinutes(i.expiresInMinutes)} e si può usare una volta sola.`,
      ],
      button: { label: "Cancella il mio account", url: i.url },
      footnotes: ["Se non te lo aspettavi, ignora questa email: il tuo account non cambia."],
    });
  }
  if (i.kind === "leave_company") {
    return render("Per cancellare l'account lascia prima l'azienda", {
      heading: `Ciao ${name}, hai ancora un'azienda`,
      paragraphs: [
        "Hai chiesto di cancellare il tuo account su Organizzaty, ma fai ancora parte di un'azienda.",
        "Per uscire e cancellare l'account apri il tuo profilo e scegli Lascia l'azienda.",
      ],
      button: { label: "Vai al profilo", url: i.url },
      footnotes: ["Se non te lo aspettavi, ignora questa email."],
    });
  }
  return render("Il tuo account è stato cancellato", {
    heading: `Ciao ${name}, il tuo account è stato cancellato`,
    paragraphs: [
      "I tuoi dati personali sono stati cancellati da Organizzaty e non puoi più accedere con questo account.",
      "Se non sei stato tu, scrivi subito all'assistenza di Organizzaty.",
    ],
    footnotes: [],
  });
}
