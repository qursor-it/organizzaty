/**
 * Renderer del documento preventivo: view-model → stringa HTML.
 *
 * Costruzione di stringhe, non di elementi React, e non per gusto: nel grafo
 * dell'app `react-dom/server` non è importabile (il layer RSC lancia
 * all'import), quindi un renderer JSX non potrebbe essere condiviso fra
 * anteprima e stampa. Così invece la STESSA funzione produce i byte che il
 * browser mostra nell'anteprima e quelli che il sidecar trasforma in PDF
 * (Fase 5): identici per costruzione, non "molto simili".
 *
 * Regole del file:
 * - ogni testo interpolato passa da `esc()`;
 * - i campi rich-text entrano tali e quali (sono sanitizzati alla scrittura da
 *   `quote.sanitize.ts`, e l'anteprima li ri-sanitizza in modo difensivo prima
 *   di `dangerouslySetInnerHTML`);
 * - ciò che è vuoto non si renderizza: niente titoli di sezione orfani.
 */
import { esc, escUrl } from "./escape";
import { resolveQuoteDocTemplate, type QuoteDocBlockKey } from "./templates";
import type { QuoteDocumentViewModel } from "./types";

/**
 * Frammento rich-text già sanitizzato, pronto per il documento. I toggle
 * (`<details>`) si stampano aperti: chiusi, in anteprima e nel PDF resterebbe
 * solo il titolo. Si fa qui, al render, e non in sanitizzazione: il valore
 * salvato resta un toggle normale per l'editor.
 */
function rich(html: string): string {
  return html.replace(/<details>/g, "<details open>");
}

/** Concatena i pezzi non vuoti: il filtro è ciò che tiene fuori le sezioni vuote. */
function join(parts: (string | null | undefined)[]): string {
  return parts.filter((part): part is string => Boolean(part)).join("\n");
}

function block(title: string, body: string, extraClass = ""): string {
  const cls = extraClass ? `qdoc-block ${extraClass}` : "qdoc-block";
  return `<section class="${cls}">
<h2 class="qdoc-block-title">${esc(title)}</h2>
${body}
</section>`;
}

/**
 * Testata a due colonne: a SINISTRA il marchio del destinatario, a DESTRA
 * l'emittente con le coordinate del documento ("BRANDART … QURSOR").
 *
 * Il contenitore di sinistra si emette anche vuoto: con `space-between` è ciò
 * che tiene il blocco emittente a destra quando il cliente non ha un logo,
 * senza far saltare la testata da un preventivo all'altro.
 */
function renderHeader(vm: QuoteDocumentViewModel): string {
  const { brand, client, header } = vm;
  const brandMark = brand.logoUrl
    ? `<img class="qdoc-brand-logo" src="${escUrl(brand.logoUrl)}" alt="${esc(brand.name)}" />`
    : `<div class="qdoc-brand-name">${esc(brand.name)}</div>`;
  const clientMark = client.logoUrl
    ? `<img class="qdoc-client-logo" src="${escUrl(client.logoUrl)}" alt="${esc(client.name)}" />`
    : "";
  return `<header class="qdoc-header">
<div class="qdoc-header-party">
${clientMark}
</div>
<div class="qdoc-header-issuer">
<div class="qdoc-brand">
${join([
  brandMark,
  brand.website ? `<div class="qdoc-brand-site">${esc(brand.website)}</div>` : null,
])}
</div>
<div class="qdoc-meta">
${join([
  `<span class="qdoc-meta-number">${esc(header.number)}</span>`,
  header.issueDate ? `<span class="qdoc-meta-row">Data ${esc(header.issueDate)}</span>` : null,
  header.validUntil
    ? `<span class="qdoc-meta-row">Valido fino al ${esc(header.validUntil)}</span>`
    : null,
])}
</div>
</div>
</header>`;
}

function renderTitleBlock(vm: QuoteDocumentViewModel): string {
  const { header, client } = vm;
  const parties = client.name
    ? `<div class="qdoc-parties">
<div class="qdoc-party">
<span class="qdoc-party-label">Cliente</span>
<div class="qdoc-party-name">${esc(client.name)}</div>
${client.addressLines
  .map((line) => `<div class="qdoc-party-line">${esc(line)}</div>`)
  .join("\n")}
</div>
</div>`
    : "";

  const subject = header.subject
    ? `<div class="qdoc-subject">
<span class="qdoc-subject-label">Oggetto</span>
<p class="qdoc-subject-text">${esc(header.subject)}</p>
</div>`
    : "";

  const body = join([
    header.title ? `<h1 class="qdoc-title">${esc(header.title)}</h1>` : null,
    header.subtitle ? `<p class="qdoc-subtitle">${esc(header.subtitle)}</p>` : null,
    parties,
    subject,
  ]);
  return body ? `<section class="qdoc-title-block">\n${body}\n</section>` : "";
}

function renderIntro(vm: QuoteDocumentViewModel): string {
  if (!vm.introHtml) return "";
  return `<section class="qdoc-block qdoc-intro qdoc-rich">${rich(vm.introHtml)}</section>`;
}

function renderPhases(vm: QuoteDocumentViewModel): string {
  if (vm.phases.length === 0) return "";
  const phases = vm.phases
    .map((phase, index) => {
      const facts = join([
        phase.deliverable
          ? `<div class="qdoc-fact"><span class="qdoc-fact-label">Deliverable</span><span class="qdoc-fact-value">${esc(phase.deliverable)}</span></div>`
          : null,
        phase.effortDaysLabel
          ? `<div class="qdoc-fact"><span class="qdoc-fact-label">Impegno stimato</span><span class="qdoc-fact-value">${esc(phase.effortDaysLabel)}</span></div>`
          : null,
      ]);
      const lead = `<div class="qdoc-phase-lead">
${join([
  `<div class="qdoc-phase-head">
<h3 class="qdoc-phase-title"><span class="qdoc-phase-index">${index + 1}.</span> ${esc(phase.title)}</h3>
<span class="qdoc-phase-amount">${esc(phase.amountLabel)}</span>
</div>`,
  phase.subtitle ? `<p class="qdoc-phase-subtitle">${esc(phase.subtitle)}</p>` : null,
])}
</div>`;
      return `<article class="qdoc-phase">
${join([
  lead,
  phase.descriptionHtml
    ? `<div class="qdoc-phase-body qdoc-rich">${rich(phase.descriptionHtml)}</div>`
    : null,
  facts ? `<div class="qdoc-phase-facts">\n${facts}\n</div>` : null,
])}
</article>`;
    })
    .join("\n");
  return block("Fasi di lavoro", phases);
}

function renderEconomics(vm: QuoteDocumentViewModel): string {
  // Il riepilogo esiste in funzione delle fasi: senza fasi non c'è nulla da
  // riepilogare, e una tabella col solo "Totale € 0,00" sarebbe rumore.
  if (vm.phases.length === 0) return "";
  const { summary } = vm;

  const rows = summary.rows
    .map(
      (row) =>
        `<tr><td>${esc(row.label)}</td><td class="qdoc-amount">${esc(row.amountLabel)}</td></tr>`,
    )
    .join("\n");

  const footRows = join([
    `<tr><td>Subtotale</td><td class="qdoc-amount">${esc(summary.subtotalLabel)}</td></tr>`,
    summary.discountLabel
      ? `<tr><td>Sconto</td><td class="qdoc-amount">${esc(summary.discountLabel)}</td></tr>`
      : null,
    summary.taxLabel
      ? `<tr><td>IVA ${esc(summary.taxRateLabel)}</td><td class="qdoc-amount">${esc(summary.taxLabel)}</td></tr>`
      : null,
    summary.marcaDaBolloLabel
      ? `<tr><td>Marca da bollo</td><td class="qdoc-amount">${esc(summary.marcaDaBolloLabel)}</td></tr>`
      : null,
    `<tr class="qdoc-total"><td>Totale</td><td class="qdoc-amount">${esc(summary.totalLabel)}</td></tr>`,
  ]);

  const table = join([
    `<table class="qdoc-table">
<thead><tr><th>Fase</th><th class="qdoc-amount">Importo</th></tr></thead>
<tbody>
${rows}
</tbody>
<tfoot>
${footRows}
</tfoot>
</table>`,
    summary.totalDaysLabel
      ? `<p class="qdoc-total-days">Impegno complessivo stimato: ${esc(summary.totalDaysLabel)}</p>`
      : null,
  ]);

  return block("Riepilogo economico", table, "qdoc-break-avoid");
}

function renderTimeline(vm: QuoteDocumentViewModel): string {
  if (vm.timeline.length === 0) return "";
  const items = vm.timeline
    .map(
      (item) => `<li class="qdoc-timeline-item">
<span class="qdoc-timeline-label">${esc(item.label)}</span>
<span class="qdoc-timeline-period">${esc(item.period)}</span>
</li>`,
    )
    .join("\n");
  return block("Tempistiche", `<ol class="qdoc-timeline">\n${items}\n</ol>`);
}

function renderSections(vm: QuoteDocumentViewModel): string {
  if (vm.sections.length === 0) return "";
  return vm.sections
    .map((section) =>
      block(
        section.label,
        `<div class="qdoc-section-body qdoc-rich">${rich(section.contentHtml)}</div>`,
        "qdoc-break-avoid",
      ),
    )
    .join("\n");
}

function renderClauses(vm: QuoteDocumentViewModel): string {
  if (vm.clauses.length === 0) return "";
  const clauses = vm.clauses
    .map(
      (clause) => `<article class="qdoc-clause">
<h3 class="qdoc-clause-title">${esc(clause.title)}</h3>
<div class="qdoc-clause-body qdoc-rich">${rich(clause.bodyHtml)}</div>
</article>`,
    )
    .join("\n");
  return block("Condizioni", clauses);
}

const BLOCK_RENDERERS: Record<
  QuoteDocBlockKey,
  (vm: QuoteDocumentViewModel) => string
> = {
  intro: renderIntro,
  phases: renderPhases,
  economics: renderEconomics,
  timeline: renderTimeline,
  sections: renderSections,
  clauses: renderClauses,
};

/**
 * Spazio firme in coda: a sinistra l'emittente, con la firma caricata dal suo
 * profilo (o la riga vuota da firmare a mano), a destra l'accettazione del
 * cliente. Fisso come testata e piè di pagina, non un blocco del template.
 */
function renderSignatures(vm: QuoteDocumentViewModel): string {
  const { issuer, brand, client } = vm;
  if (!issuer) return "";
  const signature = issuer.signatureUrl
    ? `<img class="qdoc-signature-img" src="${escUrl(issuer.signatureUrl)}" alt="Firma di ${esc(issuer.name)}" />`
    : "";
  return `<section class="qdoc-signatures">
<div class="qdoc-signature">
<span class="qdoc-signature-label">Per ${esc(brand.name)}</span>
<div class="qdoc-signature-line">${signature}</div>
<div class="qdoc-signature-name">${esc(issuer.name)}</div>
</div>
<div class="qdoc-signature">
<span class="qdoc-signature-label">Per accettazione</span>
<div class="qdoc-signature-line"></div>
<div class="qdoc-signature-name">${esc(client.name)}</div>
<div class="qdoc-signature-date">Data</div>
</div>
</section>`;
}

function renderFooter(vm: QuoteDocumentViewModel): string {
  const { header } = vm;
  return `<footer class="qdoc-footer">
${join([
  `<span>Preventivo ${esc(header.number)}</span>`,
  header.validUntil ? `<span>Valido fino al ${esc(header.validUntil)}</span>` : null,
])}
</footer>`;
}

/**
 * Markup INTERNO del documento: la sola radice `.qdoc`, senza `<html>` né CSS.
 * È ciò che l'anteprima inietta nel proprio contenitore `.qdoc-page`.
 */
export function renderQuoteDocumentHtml(vm: QuoteDocumentViewModel): string {
  const template = resolveQuoteDocTemplate(vm.templateId);
  const blocks = template.sectionOrder.map((key) => BLOCK_RENDERERS[key](vm));
  return `<div class="qdoc" data-template="${esc(template.id)}">
${join([
  renderHeader(vm),
  renderTitleBlock(vm),
  ...blocks,
  renderSignatures(vm),
  renderFooter(vm),
])}
</div>`;
}

/**
 * Documento HTML completo e autoportante (CSS incluso inline): è la forma che
 * il sidecar di stampa consumerà in Fase 5. L'anteprima NON usa questa
 * funzione — nel browser il CSS vive già nella pagina.
 */
export function renderQuoteDocumentPage(
  vm: QuoteDocumentViewModel,
  css: string,
): string {
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(vm.header.number)}</title>
<style>
${css}
</style>
</head>
<body>
<div class="qdoc-page">
${renderQuoteDocumentHtml(vm)}
</div>
</body>
</html>`;
}
