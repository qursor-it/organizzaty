import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Stato vuoto a blocco: unica resa per sezioni, tabelle e pagine intere.
 * Una riga che dice cosa manca, un suggerimento facoltativo su come
 * riempirlo e, quando esiste, l'azione che lo risolve.
 *
 * `size="compact"` sta dentro una card di sezione o una tabella, `default`
 * occupa una pagina o un pannello a tutta altezza.
 *
 * Non copre l'avviso *inline* dei pannelli densi (allegati in una barra
 * laterale, tendine): lì la riga resta allineata a sinistra, a 12px, perché
 * un blocco centrato spezzerebbe la lista.
 */
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  size = "compact",
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  size?: "compact" | "default";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1 px-6 text-center",
        size === "compact" ? "py-6" : "py-16",
        className,
      )}
    >
      {Icon ? <Icon className="mb-1 size-5 text-muted-foreground" aria-hidden /> : null}
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      {hint ? <p className="max-w-sm text-xs text-muted-foreground/70">{hint}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
