import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { StatusBadge, type StatusKind } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

/**
 * Primitivi condivisi delle sezioni delle schede (cliente, progetto, lead).
 *
 * Le schede non hanno tab: ogni sezione è una card con un `id` di ancora, e
 * KPI e azioni rapide ci arrivano con uno scroll-to-anchor. `scroll-mt-16`
 * tiene il titolo sotto la topbar fissa quando si atterra sull'ancora.
 */
export function SectionCard({
  id,
  title,
  icon: Icon,
  count,
  action,
  className,
  contentClassName,
  children,
}: {
  id: string;
  title: ReactNode;
  icon?: LucideIcon;
  count?: number;
  /** Contenuto allineato a destra nell'header (link "Tutti →", matita, ...). */
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <Card id={id} className={cn("scroll-mt-16 gap-4", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {Icon ? <Icon className="size-4 text-muted-foreground" /> : null}
          {title}
          {count !== undefined ? (
            <span className="text-sm font-normal text-muted-foreground tabular-nums">
              · {count}
            </span>
          ) : null}
        </CardTitle>
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}

/**
 * Riga etichetta/valore delle card anagrafiche nel rail (Dati del cliente,
 * Dettagli del progetto). Un valore vuoto diventa «—».
 */
export function InfoRow({
  label,
  value,
  extra,
  href,
  mono = false,
  tabular = false,
}: {
  label: string;
  value: ReactNode;
  /** Seconda riga sotto il valore (es. la riga civico/città dell'indirizzo). */
  extra?: ReactNode;
  /** Link esterno (si apre in una nuova scheda). */
  href?: string | null;
  mono?: boolean;
  tabular?: boolean;
}) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="flex items-baseline gap-3 py-2 text-sm first:pt-0 last:pb-0">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          "min-w-0 flex-1 break-words",
          mono && "font-mono text-sm",
          tabular && "tabular-nums",
        )}
      >
        {empty ? (
          <span className="text-muted-foreground">—</span>
        ) : href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            {value}
          </a>
        ) : (
          value
        )}
        {extra ? <span className="block">{extra}</span> : null}
      </span>
    </div>
  );
}

/** Link "vedi tutti" nell'header di una sezione. */
export function SectionLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      {label}
      <span aria-hidden>→</span>
    </Link>
  );
}


export interface SectionLinkItem {
  id: string;
  href?: string;
  primary: string;
  secondary?: string;
  badge?: string;
  badgeKind?: StatusKind;
}

/** Elenco compatto di righe con badge di stato, opzionalmente cliccabili. */
export function SectionLinkList({
  items,
  empty,
}: {
  items: SectionLinkItem[];
  empty: string;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="divide-y rounded-lg border">
      {items.map((it) => {
        const inner = (
          <>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{it.primary}</div>
              {it.secondary ? (
                <div className="text-sm text-muted-foreground tabular-nums">
                  {it.secondary}
                </div>
              ) : null}
            </div>
            {it.badge && it.badgeKind ? (
              <StatusBadge kind={it.badgeKind} value={it.badge} />
            ) : null}
          </>
        );
        return it.href ? (
          <Link
            key={it.id}
            href={it.href}
            className="flex items-center justify-between gap-3 p-3 hover:bg-muted/50"
          >
            {inner}
          </Link>
        ) : (
          <div key={it.id} className="flex items-center justify-between gap-3 p-3">
            {inner}
          </div>
        );
      })}
    </div>
  );
}
