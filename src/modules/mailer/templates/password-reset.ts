import { formatMinutes, render, safeHeader, type Rendered } from "./layout";

export function renderPasswordReset(i: { name: string; url: string; expiresInMinutes: number }): Rendered {
  return render("Reimposta la password di Organizzaty", {
    heading: `Ciao ${safeHeader(i.name)}, reimposta la password`,
    paragraphs: [
      "Abbiamo ricevuto la richiesta di scegliere una nuova password per il tuo accesso a Organizzaty.",
      `Il link vale ${formatMinutes(i.expiresInMinutes)} e si può usare una volta sola.`,
    ],
    button: { label: "Scegli una nuova password", url: i.url },
    footnotes: ["Se non te lo aspettavi, ignora questa email: la tua password non cambia."],
  });
}
