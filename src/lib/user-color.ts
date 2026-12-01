/**
 * Identità visiva di una persona: iniziali e colore, uguali ovunque compaia.
 *
 * Il colore è derivato dall'**id** e non dal nome: chi cambia nome non cambia
 * colore, e due omonimi restano distinguibili. È la stessa funzione che
 * alimenta i cursori e gli avatar della presenza collaborativa, così la
 * persona che vedi scrivere in una nota ha lo stesso colore del suo avatar
 * sulla card kanban.
 */
const USER_COLOR_PALETTE = [
  "#7950f2", // violet
  "#e64980", // pink
  "#4c6ef5", // indigo
  "#228be6", // blue
  "#15aabf", // cyan
  "#12b886", // teal
  "#40c057", // green
  "#82c91e", // lime
  "#fab005", // yellow
  "#fd7e14", // orange
  "#fa5252", // red
] as const;

/**
 * Colore deterministico per un utente: stessa chiave → sempre lo stesso
 * colore (nessuna randomness, indipendente dall'ordine di connessione), così
 * resta stabile tra sessioni e reconnect diversi.
 */
export function userColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return USER_COLOR_PALETTE[Math.abs(hash) % USER_COLOR_PALETTE.length];
}

/** Iniziali per l'avatar (max 2 lettere). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Stile dell'avatar a pastiglia: fondo tenue e testo nel colore pieno.
 * Tenue e non pieno perché questi avatar stanno dentro card e righe di
 * elenco, dove undici cerchi saturi ruberebbero la scena al contenuto.
 */
export function userAvatarStyle(userId: string | null | undefined) {
  if (!userId) return undefined;
  const color = userColor(userId);
  return { backgroundColor: `${color}33`, color };
}

export { USER_COLOR_PALETTE };
