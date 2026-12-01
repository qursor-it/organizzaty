import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Card metrica in stile "Studio Admin": icona in tile, label, valore grande
 * tabulare, sottotitolo. Gradiente tenue dal basso in light, piatta in dark.
 */
export function MetricCard({
  icon: Icon,
  label,
  value,
  hint,
  className,
  compactOnMobile = false,
}: {
  icon: LucideIcon;
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
  /**
   * Sotto `sm` riduce la card all'essenziale — via icona e hint, valore più
   * piccolo, padding stretto — per stare in due colonne su un telefono senza
   * occupare una schermata intera. Da `sm` in su la card è identica a sempre,
   * quindi accenderlo non tocca gli altri consumatori (overview, soldi, audit).
   */
  compactOnMobile?: boolean;
}) {
  return (
    <Card
      className={cn(
        "gap-4 bg-linear-to-t from-primary/5 to-card dark:bg-card dark:bg-none",
        compactOnMobile && "max-sm:gap-2 max-sm:py-4",
        className,
      )}
    >
      {/* Senza l'icona la seconda riga della griglia dell'header lascerebbe il
          suo gap: sotto `sm` l'header torna a una riga sola. */}
      <CardHeader
        className={cn(compactOnMobile && "max-sm:grid-rows-[auto] max-sm:px-3")}
      >
        <CardTitle className={cn(compactOnMobile && "max-sm:hidden")}>
          <div className="flex size-7 items-center justify-center rounded-lg border bg-muted text-muted-foreground">
            <Icon className="size-4" />
          </div>
        </CardTitle>
        <CardDescription className={cn(compactOnMobile && "max-sm:text-xs")}>
          {label}
        </CardDescription>
      </CardHeader>
      <CardContent
        className={cn(
          "flex flex-1 flex-col justify-center gap-1",
          compactOnMobile && "max-sm:px-3",
        )}
      >
        <div
          className={cn(
            "text-3xl font-medium tabular-nums leading-none tracking-tight",
            compactOnMobile && "max-sm:text-xl",
          )}
        >
          {value}
        </div>
        {hint ? (
          <p
            className={cn(
              "text-sm text-muted-foreground",
              compactOnMobile && "max-sm:hidden",
            )}
          >
            {hint}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * Tile KPI cliccabile: porta alla card della scheda che spiega il numero
 * (scroll-to-anchor). Stesso contorno di focus in cliente, progetto e documenti.
 */
export function MetricTileLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {children}
    </a>
  );
}
