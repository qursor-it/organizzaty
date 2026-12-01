/** Cornice comune delle email di sistema: tabella con stili in linea, nessuna risorsa esterna. */

export type Rendered = { subject: string; text: string; html: string };

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Rende innocuo per l'HTML un testo scelto dall'utente. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** Per oggetto e nome del mittente: toglie a capo e caratteri di controllo (iniezione di intestazioni). */
export function safeHeader(s: string): string {
  return s
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Link assoluto da APP_URL; null se la variabile manca (nelle email non si ripiega su localhost). */
export function appUrl(path: string): string | null {
  const base = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (!base) return null;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Testo di un tempo di validità espresso in minuti. */
export function formatMinutes(minutes: number): string {
  if (minutes === 60) return "un'ora";
  if (minutes > 60 && minutes % 60 === 0) return `${minutes / 60} ore`;
  return minutes === 1 ? "1 minuto" : `${minutes} minuti`;
}

export function formatDays(days: number): string {
  return days === 1 ? "1 giorno" : `${days} giorni`;
}

const ACCENT = "#2f5fd0";
const FONT = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

export type LayoutInput = {
  /** Titolo nel corpo (testo semplice, viene scappato). */
  heading: string;
  /** Paragrafi in testo semplice (vengono scappati). */
  paragraphs: string[];
  /** Pulsante: etichetta e link. Assente negli avvisi che non chiedono di fare nulla. */
  button?: { label: string; url: string };
  /** Un secondo link sotto il pulsante: in HTML e' un collegamento vero, nel testo "etichetta: indirizzo". */
  secondaryLink?: { label: string; url: string };
  /** Righe finali piccole (es. "Se non te lo aspettavi, ignora questa email."). */
  footnotes: string[];
};

export function renderLayoutHtml(i: LayoutInput): string {
  const paragraphs = i.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#222222;">${escapeHtml(p)}</p>`)
    .join("");
  const notes = i.footnotes
    .map((p) => `<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#666666;">${escapeHtml(p)}</p>`)
    .join("");
  const button = i.button
    ? (() => {
        const url = escapeHtml(i.button.url);
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px;"><tr><td style="background:${ACCENT};border-radius:6px;"><a href="${url}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;font-family:${FONT};">${escapeHtml(i.button.label)}</a></td></tr></table>
<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#666666;">Se il pulsante non funziona, copia questo indirizzo nel browser:<br><a href="${url}" style="color:${ACCENT};word-break:break-all;">${url}</a></p>`;
      })()
    : "";
  const secondary = i.secondaryLink
    ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#222222;">${escapeHtml(i.secondaryLink.label)}: <a href="${escapeHtml(i.secondaryLink.url)}" style="color:${ACCENT};word-break:break-all;">${escapeHtml(i.secondaryLink.url)}</a></p>`
    : "";
  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(i.heading)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f6;font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:8px;">
<tr><td style="padding:20px 32px;border-bottom:3px solid ${ACCENT};font-size:18px;font-weight:bold;color:${ACCENT};font-family:${FONT};">Organizzaty</td></tr>
<tr><td style="padding:28px 32px 8px;font-family:${FONT};">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:#111111;">${escapeHtml(i.heading)}</h1>
${paragraphs}
${button}
${secondary}
</td></tr>
<tr><td style="padding:8px 32px 28px;font-family:${FONT};">${notes}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

export function renderLayoutText(i: LayoutInput): string {
  return [
    i.heading,
    "",
    ...i.paragraphs.flatMap((p) => [p, ""]),
    ...(i.button ? [`${i.button.label}:`, i.button.url, ""] : []),
    ...(i.secondaryLink ? [`${i.secondaryLink.label}:`, i.secondaryLink.url, ""] : []),
    ...i.footnotes,
    "",
    "Organizzaty",
    "",
  ].join("\n");
}

export function render(subject: string, i: LayoutInput): Rendered {
  return { subject: safeHeader(subject), text: renderLayoutText(i), html: renderLayoutHtml(i) };
}
