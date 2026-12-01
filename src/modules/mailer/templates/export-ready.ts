import { render, safeHeader, type Rendered } from "./layout";

export function renderExportReady(i: { name: string; outcome: "ready" | "failed"; url: string }): Rendered {
  const name = safeHeader(i.name);
  if (i.outcome === "ready") {
    return render("Il tuo archivio di Organizzaty è pronto", {
      heading: `Ciao ${name}, l'archivio è pronto`,
      paragraphs: ["L'archivio dei tuoi dati è pronto. Lo trovi nella pagina delle impostazioni, dove puoi scaricarlo."],
      button: { label: "Vai all'archivio", url: i.url },
      footnotes: ["Se non te lo aspettavi, ignora questa email."],
    });
  }
  return render("L'archivio di Organizzaty non è riuscito", {
    heading: `Ciao ${name}, l'archivio non è riuscito`,
    paragraphs: ["Non siamo riusciti a preparare l'archivio dei tuoi dati. Puoi riprovare dalla pagina delle impostazioni."],
    button: { label: "Vai alla pagina", url: i.url },
    footnotes: ["Se non te lo aspettavi, ignora questa email."],
  });
}
