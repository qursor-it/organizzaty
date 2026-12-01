import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/** Intestazione pagina: titolo + sottotitolo, con eventuale pulsante azione. */
export function PageHeaderSkeleton({ action = false }: { action?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      {action ? <Skeleton className="h-9 w-32" /> : null}
    </div>
  );
}

/** Barra filtri (qualche campo allineato). */
export function FilterBarSkeleton() {
  return (
    <div className="flex flex-wrap gap-3">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-9 w-36" />
      <Skeleton className="h-9 w-20" />
    </div>
  );
}

/** Righe di una lista (senza wrapper Card, come le pagine attuali). */
export function ListRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </div>
  );
}

/** Scheletro generico di una pagina lista (default per il dashboard). */
export function ListPageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton action />
      <div className="space-y-4">
        <FilterBarSkeleton />
        <ListRowsSkeleton rows={rows} />
      </div>
    </div>
  );
}

/** Scheletro a card metriche (overview, prospettive). */
export function CardsSkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: cards }).map((_, i) => (
        <Card key={i}>
          <CardHeader className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-7 w-20" />
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

/** Scheletro di una pagina di dettaglio (breadcrumb + titolo + blocchi card). */
export function DetailPageSkeleton({ blocks = 2 }: { blocks?: number }) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-64 max-w-full" />
      </div>
      {Array.from({ length: blocks }).map((_, i) => (
        <Card key={i}>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Scheletro della board kanban (colonne con card). */
export function BoardSkeleton({ columns = 5 }: { columns?: number }) {
  return (
    <div className="flex h-full flex-col gap-4">
      <PageHeaderSkeleton />
      <div className="flex flex-1 gap-3 overflow-x-auto pb-2">
        {Array.from({ length: columns }).map((_, c) => (
          <div
            key={c}
            className="flex w-72 shrink-0 flex-col gap-2 rounded-lg border bg-muted/30 p-2"
          >
            <Skeleton className="h-5 w-32" />
            {Array.from({ length: 3 }).map((_, r) => (
              <Skeleton key={r} className="h-20 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Scheletro della board note (breadcrumb + cartelle a griglia + note a griglia). */
export function NoteBoardSkeleton({ breadcrumb = true }: { breadcrumb?: boolean } = {}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {breadcrumb ? <Skeleton className="h-4 w-40" /> : null}
      <div className="space-y-2">
        <Skeleton className="h-3 w-16" />
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full sm:w-40" />
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-12" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Scheletro dell'editor nota a tutto schermo (barra sottile + colonna centrata). */
export function NoteEditorSkeleton() {
  return (
    <div className="-m-4 flex h-[calc(100dvh-4rem)] flex-col md:-m-6 md:h-[calc(100dvh-3rem)]">
      <div className="flex h-[46px] shrink-0 items-center gap-2 border-b px-3.5">
        <Skeleton className="h-4 w-40" />
        <div className="flex-1" />
        <Skeleton className="h-6 w-20" />
      </div>
      <div className="mx-auto w-full max-w-[760px] space-y-4 px-6 pt-8 sm:px-10">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}

/** Scheletro del calendario (header + toolbar board + griglia mensile). */
export function CalendarSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton action />
      <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-8 w-64" />
        </div>
        <div className="grid grid-cols-7 gap-px bg-border/60 p-px">
          {Array.from({ length: 35 }).map((_, i) => (
            <Skeleton key={i} className="h-27 w-full rounded-none" />
          ))}
        </div>
      </div>
    </div>
  );
}
