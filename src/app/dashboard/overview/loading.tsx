import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {  } from "../_components/page-skeletons";

/** Card metrica: icona + label + valore grande, come MetricCard. */
function MetricCardSkeleton() {
  return (
    <Card className="gap-4">
      <CardHeader className="space-y-2">
        <Skeleton className="size-7 rounded-lg" />
        <Skeleton className="h-4 w-24" />
      </CardHeader>
      <CardContent className="space-y-2">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-4 w-32" />
      </CardContent>
    </Card>
  );
}

/** Card generica titolo + blocco contenuto di altezza data. */
function ChartCardSkeleton({
  className,
  contentHeight = "h-64",
}: {
  className?: string;
  contentHeight?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="space-y-2">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent>
        <Skeleton className={`w-full ${contentHeight}`} />
      </CardContent>
    </Card>
  );
}

/** Card con righe di lista (titolo + N righe), come Task fermi/Note recenti/Lead recenti. */
function ListCardSkeleton({ className, rows = 4 }: { className?: string; rows?: number }) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
      </CardHeader>
      <CardContent className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Scheletro della dashboard overview, ricalcato sulla struttura reale della
 * pagina (KPI economiche, Flusso di cassa + Allocazione conti, Task/Progetti/Note,
 * Flusso lead + Pipeline/Lead recenti/Preventivi, Richiede attenzione) — evita
 * il "salto" di layout tra scheletro generico e contenuto reale.
 */
export default function OverviewLoading() {
  return (
    <div className="flex flex-col gap-8">

      <section className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <MetricCardSkeleton key={i} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <ChartCardSkeleton className="lg:col-span-2" />
          <ChartCardSkeleton contentHeight="h-44" />
        </div>
      </section>

      <section className="space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr_1fr]">
          <ListCardSkeleton rows={3} />
          <ChartCardSkeleton contentHeight="h-40" />
          <ListCardSkeleton rows={4} />
        </div>
      </section>

      <section className="space-y-4">
        <ChartCardSkeleton contentHeight="h-64" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
          <ChartCardSkeleton contentHeight="h-56" />
          <ListCardSkeleton rows={5} />
          <MetricCardSkeleton />
        </div>
      </section>

      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-44" />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
