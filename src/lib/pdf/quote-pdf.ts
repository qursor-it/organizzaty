import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface QuotePdfData {
  number: string;
  title?: string | null;
  issueDate?: Date | null;
  validUntil?: Date | null;
  currency: string;
  issuer: {
    displayName: string;
    vatNumber?: string | null;
    taxCode?: string | null;
    address?: string | null;
    email?: string | null;
  };
  client: {
    name: string;
    vatNumber?: string | null;
    address?: string | null;
  };
  lines: {
    title: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  subtotalAmount: number;
  discountAmount: number;
  contributoPrevidenzialeAmount: number;
  taxAmount: number;
  marcaDaBolloAmount: number;
  totalAmount: number;
  notes?: string | null;
  terms?: string | null;
  brandName?: string | null;
}

function fmt(n: number): string {
  return n.toFixed(2);
}

/** Spezza `s` su più righe che stanno entro `maxWidth` alla dimensione data. */
function wrapText(
  s: string,
  font: import("pdf-lib").PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = words[0];
  for (const word of words.slice(1)) {
    const candidate = `${current} ${word}`;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
}

/** Genera un PDF semplice ma valido per un preventivo. */
export async function generateQuotePdf(data: QuotePdfData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  let page = pdf.addPage([595, 842]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width } = page.getSize();
  const margin = 50;
  let y = 800;

  const text = (
    s: string,
    x: number,
    yy: number,
    size = 10,
    useBold = false,
  ) => {
    page.drawText(s, { x, y: yy, size, font: useBold ? bold : font, color: rgb(0, 0, 0) });
  };

  /** Va a una nuova pagina se non c'è più spazio, aggiornando `page` (non solo `y`). */
  const ensureSpace = (minY = 120) => {
    if (y < minY) {
      page = pdf.addPage([595, 842]);
      y = 800;
    }
  };

  text(`Preventivo ${data.number}`, margin, y, 18, true);
  y -= 24;
  if (data.title) {
    text(data.title, margin, y, 12);
    y -= 18;
  }

  // Mittente
  y -= 6;
  text("Da:", margin, y, 9, true);
  text("Cliente:", width / 2, y, 9, true);
  y -= 14;
  const issuerLines = [
    data.issuer.displayName,
    data.issuer.vatNumber ? `P.IVA ${data.issuer.vatNumber}` : "",
    data.issuer.address ?? "",
    data.issuer.email ?? "",
  ].filter(Boolean);
  const clientLines = [
    data.client.name,
    data.client.vatNumber ? `P.IVA ${data.client.vatNumber}` : "",
    data.client.address ?? "",
  ].filter(Boolean);
  const rows = Math.max(issuerLines.length, clientLines.length);
  for (let i = 0; i < rows; i++) {
    if (issuerLines[i]) text(issuerLines[i], margin, y, 9);
    if (clientLines[i]) text(clientLines[i], width / 2, y, 9);
    y -= 12;
  }

  // Date
  y -= 8;
  if (data.issueDate) text(`Data: ${data.issueDate.toISOString().slice(0, 10)}`, margin, y, 9);
  if (data.validUntil)
    text(`Valido fino al: ${data.validUntil.toISOString().slice(0, 10)}`, width / 2, y, 9);
  y -= 22;

  // Righe (intestazione)
  text("Descrizione", margin, y, 9, true);
  text("Qta", 360, y, 9, true);
  text("Prezzo", 420, y, 9, true);
  text("Totale", 500, y, 9, true);
  y -= 4;
  page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5 });
  y -= 14;

  const descColWidth = 360 - margin - 10;
  for (const line of data.lines) {
    ensureSpace();
    const wrapped = wrapText(line.title, font, 9, descColWidth);
    text(wrapped[0], margin, y, 9);
    text(fmt(line.quantity), 360, y, 9);
    text(fmt(line.unitPrice), 420, y, 9);
    text(fmt(line.lineTotal), 500, y, 9);
    y -= 14;
    for (const extra of wrapped.slice(1)) {
      ensureSpace();
      text(extra, margin, y, 9);
      y -= 14;
    }
  }

  // Totali
  y -= 8;
  page.drawLine({ start: { x: 360, y }, end: { x: width - margin, y }, thickness: 0.5 });
  y -= 16;
  const totalRow = (label: string, value: number, useBold = false) => {
    text(label, 360, y, 9, useBold);
    text(`${fmt(value)} ${data.currency}`, 480, y, 9, useBold);
    y -= 14;
  };
  totalRow("Imponibile", data.subtotalAmount);
  if (data.discountAmount > 0) totalRow("Sconto", -data.discountAmount);
  if (data.contributoPrevidenzialeAmount > 0)
    totalRow("Contributo prev.", data.contributoPrevidenzialeAmount);
  if (data.taxAmount > 0) totalRow("IVA", data.taxAmount);
  if (data.marcaDaBolloAmount > 0) totalRow("Marca da bollo", data.marcaDaBolloAmount);
  totalRow("TOTALE", data.totalAmount, true);

  if (data.notes) {
    y -= 16;
    ensureSpace();
    text("Note:", margin, y, 9, true);
    y -= 12;
    for (const noteLine of wrapText(data.notes, font, 9, width - 2 * margin)) {
      ensureSpace();
      text(noteLine, margin, y, 9);
      y -= 12;
    }
  }
  if (data.brandName) {
    text(data.brandName, margin, 40, 8);
  }

  return pdf.save();
}
