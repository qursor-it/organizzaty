/**
 * Helper puri della libreria clausole (niente React, niente DB): stanno qui
 * perché `actions.ts` è un file "use server" e può esportare solo funzioni
 * async — e perché così sono testabili da soli.
 */

/** Voce ordinabile: la lista arriva dal repository già ordinata per position. */
export interface PositionedClause {
  id: string;
  position: number;
}

/**
 * Testo semplice ricavato dall'HTML della clausola, per l'anteprima in lista.
 *
 * Non è sanitizzazione (quella la fa il service in scrittura): serve solo a
 * mostrare un estratto leggibile senza iniettare markup nella pagina.
 */
export function clauseExcerpt(html: string, maxLength = 180): string {
  const text = decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    // I tag diventano spazi, anche quelli inline: senza questo l'estratto
    // leggerebbe "30 giorni ." invece di "30 giorni.".
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  // Taglio all'ultimo spazio: evita di troncare a metà parola.
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

// `&amp;` va decodificata per ultima, altrimenti `&amp;lt;` diventerebbe `<`.
function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Posizione di una nuova clausola: in fondo alla libreria. */
export function nextClausePosition(items: readonly PositionedClause[]): number {
  return items.reduce((max, item) => Math.max(max, item.position), -1) + 1;
}

/**
 * Sposta una clausola di una posizione e restituisce i soli aggiornamenti da
 * persistere.
 *
 * Non è un semplice scambio dei due `position`: le clausole create prima di
 * questa pagina hanno tutte `position = 0` (default dello schema) e uno scambio
 * fra due zeri non sposterebbe nulla. Qui si rinumera 0..n-1 sull'ordine
 * desiderato e si scrivono solo le righe che cambiano davvero — il che
 * normalizza le posizioni duplicate al primo spostamento.
 *
 * `items` deve essere nell'ordine mostrato a schermo (position asc, poi
 * createdAt asc: è l'ordinamento del repository).
 */
export function reorderPositions(
  items: readonly PositionedClause[],
  id: string,
  direction: "up" | "down",
): { id: string; position: number }[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return [];
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= items.length) return [];

  const reordered = items.slice();
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

  const updates: { id: string; position: number }[] = [];
  reordered.forEach((item, position) => {
    if (item.position !== position) updates.push({ id: item.id, position });
  });
  return updates;
}
