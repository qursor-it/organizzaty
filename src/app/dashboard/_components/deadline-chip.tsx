import { CalendarClock } from "lucide-react";
import { SOFT_TONE_CLASS, type Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

/**
 * Pastiglia di una scadenza nella riga meta degli header di entità (fine del
 * progetto, validità del preventivo, scadenza della fattura). Il testo e il
 * tono li decide chi la usa: rosso se passata, ambra se vicina, neutra più
 * avanti.
 */
export function DeadlineChip({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums",
        SOFT_TONE_CLASS[tone],
      )}
    >
      <CalendarClock className="size-3" />
      {label}
    </span>
  );
}
