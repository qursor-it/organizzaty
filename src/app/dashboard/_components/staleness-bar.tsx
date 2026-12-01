// ponytail: orizzonte fisso — rosso pieno dopo 7 giorni fermi; se servirà,
// renderlo configurabile per workspace/colonna.
export const STALE_DAYS = 7;

/**
 * Priorità per cui ha senso segnalare quanto un task è fermo. Su un task a
 * priorità bassa o media la barra è solo rumore: resta fermo perché non è
 * urgente, non perché qualcosa si è incagliato.
 */
const STALENESS_PRIORITIES = new Set(["high", "urgent"]);

export function showsStaleness(priority: string): boolean {
  return STALENESS_PRIORITIES.has(priority);
}

/** Giorni interi da quando il task è entrato nella colonna corrente. */
export function daysInColumn(statusChangedAt: string | Date): number {
  return Math.floor(
    (Date.now() - new Date(statusChangedAt).getTime()) / 86_400_000,
  );
}

/**
 * Barra verde→rosso: più il task resta fermo nella colonna, più si riempie.
 * Mostrata solo sui task ad alta priorità (vedi `showsStaleness`).
 *
 * Due vesti per lo stesso segnale: `inline` è la barretta con binario che vive
 * dentro una riga; `edge` è un filo appoggiato al bordo inferiore della card
 * kanban (il genitore deve essere `relative overflow-hidden`, così il filo
 * segue gli angoli arrotondati senza occupare una riga).
 */
export function StalenessBar({
  statusChangedAt,
  priority,
  variant = "inline",
}: {
  statusChangedAt: string | Date;
  priority: string;
  variant?: "inline" | "edge";
}) {
  if (!showsStaleness(priority)) return null;
  const days = daysInColumn(statusChangedAt);
  const ratio = Math.min(Math.max(days / STALE_DAYS, 0), 1);
  const hue = Math.round(120 * (1 - ratio)); // 120 = verde, 0 = rosso
  return (
    <span
      className={
        variant === "edge"
          ? "absolute inset-x-0 bottom-0 h-[3px]"
          : "h-1 min-w-4 flex-1 overflow-hidden rounded-full bg-muted"
      }
      title={days <= 0 ? "In colonna da oggi" : `In colonna da ${days} g`}
    >
      <span
        className={variant === "edge" ? "block h-full" : "block h-full rounded-full"}
        style={{
          width: `${Math.max(ratio * 100, 8)}%`,
          backgroundColor: `hsl(${hue} 70% 45%)`,
        }}
      />
    </span>
  );
}
