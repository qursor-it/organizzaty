import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CardsSkeleton, ListRowsSkeleton } from "../_components/page-skeletons";

/**
 * Scheletro di "Finanza personale", ricalcato sulla struttura reale della
 * pagina: header con toolbar anno, conti, 4 statistiche, grafico + conto
 * tasse, tabella fatture.
 */
export default function FinanzaPersonaleLoading() {
  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="hidden h-4 w-80 sm:block" />
        </div>
        <Skeleton className="h-9 w-52" />
      </div>

      <Card>
        <CardContent className="flex flex-wrap gap-4 pt-6">
          <Skeleton className="h-16 w-48" />
          <Skeleton className="h-16 w-48" />
        </CardContent>
      </Card>

      <CardsSkeleton cards={4} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <Skeleton className="h-5 w-40" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-32" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="space-y-2">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-32" />
        </CardHeader>
        <CardContent>
          <ListRowsSkeleton rows={5} />
        </CardContent>
      </Card>
    </div>
  );
}
