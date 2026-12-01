import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Testata delle schede documento (preventivo, fattura), sullo schema della
 * testata progetto: tile nel tono del cliente, sopratitolo facoltativo,
 * titolo Headline, riga meta con i collegamenti; a destra stato e kebab.
 */
export function EntityHeader({
  icon: Icon,
  tintClassName,
  eyebrow,
  title,
  meta,
  actions,
}: {
  icon: LucideIcon;
  /** Tinta della tile: `EVENT_TINT_CLASS[eventTone(clientId)]`, come progetto ed eventi. */
  tintClassName: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  meta: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      {/* Su telefono il blocco del titolo prende la riga intera e le azioni
          scendono sotto, come nella testata progetto. */}
      <div className="flex min-w-0 flex-1 items-start gap-3 max-sm:basis-full">
        <span
          aria-hidden
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl",
            tintClassName,
          )}
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          {eyebrow ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              {eyebrow}
            </div>
          ) : null}
          <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {meta}
          </div>
        </div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Voce della riga meta: icona e testo, link interno se c'è una pagina. */
export function EntityMetaItem({
  icon: Icon,
  href,
  mono = false,
  children,
}: {
  icon: LucideIcon;
  href?: string;
  mono?: boolean;
  children: ReactNode;
}) {
  const className = cn(
    "flex min-w-0 items-center gap-1.5 tabular-nums",
    mono && "font-mono text-xs",
    href && "hover:text-foreground hover:underline",
  );
  const inner = (
    <>
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </>
  );
  return href ? (
    <Link href={href} className={className}>
      {inner}
    </Link>
  ) : (
    <span className={className}>{inner}</span>
  );
}
