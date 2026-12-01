/** Colore neutro per "senza categoria" / categoria non assegnata. */
export const UNCATEGORIZED_COLOR = "#94a3b8";

/** Pallino colorato con il colore della categoria (grigio se non assegnato). */
export function CategoryDot({ color }: { color: string | null }) {
  return (
    <span
      className="inline-block size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: color ?? UNCATEGORIZED_COLOR }}
    />
  );
}
