import { Check } from "lucide-react";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { AutoSaveStatus } from "./use-auto-save";

/**
 * Esito dell'autosalvataggio accanto a un form senza pulsante "Salva"
 * (task, progetto, editor preventivo): unica resa per tutte le pagine.
 *
 * `role="status"` (aria-live cortese): senza un pulsante chi non vede lo
 * schermo non saprebbe mai se le modifiche sono al sicuro. L'errore resta un
 * `alert`, che interrompe, con il tasto per riprovare.
 */
export function SaveIndicator({
  status,
  error,
  onRetry,
}: {
  status: AutoSaveStatus;
  error: string;
  onRetry: () => void;
}) {
  if (status === "idle") return null;
  if (status === "saving")
    return (
      <span role="status" className="animate-pulse text-xs text-muted-foreground">
        Salvataggio…
      </span>
    );
  if (status === "saved")
    return (
      <span
        role="status"
        className={cn("inline-flex items-center gap-1 text-xs", TONE_FG_CLASS.success)}
      >
        Salvato
        <Check className="size-3" aria-hidden />
      </span>
    );
  return (
    <span role="alert" className="flex items-center gap-1.5 text-xs text-destructive">
      {error || "Errore"}
      <button
        type="button"
        onClick={onRetry}
        className="rounded-sm underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        Riprova
      </button>
    </span>
  );
}
