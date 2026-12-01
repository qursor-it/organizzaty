/**
 * Logica pura del campo partecipanti unificato (nessuna dipendenza da React
 * o dal DOM), così è testabile senza montare il componente.
 */

/**
 * Regex semplice per capire quando il testo digitato nella ricerca è "pronto
 * per l'invito" (qualcosa@qualcosa.qualcosa): decide solo quando mostrare la
 * voce "Invita … come esterno" nel popover, non è validazione formale — quella
 * resta allo schema Zod lato server, sull'invio del form.
 */
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  return SIMPLE_EMAIL_RE.test(value.trim());
}

/** Tronca un'email lunga per stare su una riga di chip, con ellissi in coda. */
export function truncateEmail(email: string, maxLength = 24): string {
  if (email.length <= maxLength) return email;
  return `${email.slice(0, Math.max(0, maxLength - 1))}…`;
}

/** Nome breve per la chip (solo il primo nome): "Marco Bianchi" → "Marco". */
export function shortName(name: string): string {
  const trimmed = name.trim();
  return trimmed.split(/\s+/)[0] || trimmed;
}
