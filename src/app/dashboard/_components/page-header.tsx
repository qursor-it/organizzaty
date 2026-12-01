import type { ReactNode } from "react";

/**
 * Header di pagina condiviso: titolo compatto + descrizione + azioni a destra.
 * Unica fonte della tipografia dei titoli pagina (stile minimal).
 *
 * `meta` sta sulla riga del titolo ma fuori dall'`<h1>`: un totale della
 * pagina (incassi, spese) o un badge di contesto ("Solo tu"), che non devono
 * finire nel nome della pagina letto dagli screen reader.
 */
export function PageHeader({
  title,
  meta,
  description,
  actions,
}: {
  title: ReactNode;
  meta?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {meta}
        </div>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {/* Sotto `sm` le azioni vanno a capo su una riga intera: un'azione
          primaria può allargarsi (`flex-1 sm:flex-none`) come in finanza personale. */}
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">{actions}</div>
      ) : null}
    </div>
  );
}
