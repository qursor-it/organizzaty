/**
 * Opzioni e formattazione degli orari per WhenField (il controllo data/ora
 * dell'evento): griglia a passi di 30 minuti usata dai TimeChip desktop e
 * formattazione italiana compatta delle durate (mostrata accanto alle voci
 * dell'orario di fine, per la durata risultante).
 */

/** Griglia oraria a passi di 30 minuti: "00:00", "00:30", … "23:30" (48 voci). */
export const HALF_HOUR_SLOTS: string[] = Array.from({ length: 48 }, (_, i) => {
  const hh = String(Math.floor(i / 2)).padStart(2, "0");
  const mm = i % 2 === 0 ? "00" : "30";
  return `${hh}:${mm}`;
});

/** Minuti trascorsi dalla mezzanotte per una stringa "HH:mm". */
function minutesOfDay(time: string): number {
  const [hh, mm] = time.split(":").map(Number);
  return hh * 60 + mm;
}

/** Differenza in minuti tra due orari "HH:mm" dello stesso giorno (b − a). */
export function diffMinutes(a: string, b: string): number {
  return minutesOfDay(b) - minutesOfDay(a);
}

/**
 * Formattazione italiana compatta di una durata in minuti: "45 min", "1 h",
 * "1,5 h", "2 h"… Mostrata in muted accanto alle voci successive all'inizio
 * nel TimeChip di fine (stesso giorno).
 */
export function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return `${hours} h`;
  if (rest === 30) return `${hours},5 h`;
  return `${hours} h ${rest} min`;
}
