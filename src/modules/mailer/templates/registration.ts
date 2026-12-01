import { formatMinutes, render, safeHeader, type Rendered } from "./layout";

/**
 * Le tre email della registrazione aperta (C1). Il nome e l'azienda scritti nel modulo finiscono
 * solo nell'email di conferma e solo dopo `safeHeader`; le altre due, che arrivano a chi potrebbe
 * non aver chiesto nulla, non riportano niente di quanto e' stato digitato da altri.
 */

export function renderRegistrationConfirm(i: {
  name: string;
  organizationName: string;
  url: string;
  expiresInMinutes: number;
}): Rendered {
  const name = safeHeader(i.name);
  const org = safeHeader(i.organizationName);
  return render("Conferma la tua email su Organizzaty", {
    heading: `Ciao ${name}, conferma la tua email`,
    paragraphs: [
      `Qualcuno ha chiesto di creare l'azienda ${org} su Organizzaty con questo indirizzo.`,
      `Per continuare apri il link e scegli la password. Il link vale ${formatMinutes(i.expiresInMinutes)} e si può usare una volta sola.`,
    ],
    button: { label: "Conferma l'email", url: i.url },
    footnotes: ["Se non sei stato tu, ignora questa email: senza il tuo consenso non si crea nessun account."],
  });
}

/** Per chi ha gia' un account: nessun token, solo i link per accedere e per recuperare la password. */
export function renderRegistrationExistingAccount(i: { loginUrl: string; resetUrl: string }): Rendered {
  return render("Hai già un account su Organizzaty", {
    heading: "Hai già un account",
    paragraphs: [
      "Qualcuno ha provato a registrarsi su Organizzaty con questo indirizzo, ma esiste già un account. Una persona può avere una sola azienda.",
      "Se vuoi entrare, accedi con la tua password. Se non la ricordi, puoi sceglierne una nuova.",
    ],
    button: { label: "Accedi", url: i.loginUrl },
    secondaryLink: { label: "Scegli una nuova password", url: i.resetUrl },
    footnotes: ["Se non sei stato tu, ignora questa email: non è cambiato nulla."],
  });
}

/** Per chi ha un invito in sospeso: senza link, il token dell'invito non si puo' recuperare. */
export function renderRegistrationPendingInvite(): Rendered {
  return render("Hai un invito in sospeso su Organizzaty", {
    heading: "Hai un invito in sospeso",
    paragraphs: [
      "Qualcuno ha provato a registrarsi su Organizzaty con questo indirizzo, ma c'è già un invito in attesa.",
      "Per accettarlo apri l'email dell'invito che ti è arrivata. Se non la trovi, chiedi a chi ti ha invitato di mandartela di nuovo.",
    ],
    footnotes: ["Se non sei stato tu, ignora questa email: non è cambiato nulla."],
  });
}
