import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CardsSkeleton } from "../../_components/page-skeletons";

/** Scheletro della scheda cliente: header, azioni rapide, KPI, due colonne. */
export default function Loading() {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Skeleton className="size-12 rounded-xl" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-64 max-w-full" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-32" />
        ))}
      </div>

      <CardsSkeleton />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4 lg:col-start-1">
          <BlockSkeleton rows={5} />
          <BlockSkeleton rows={3} />
        </div>
        <div className="space-y-4 lg:col-start-2">
          <BlockSkeleton rows={4} />
          <BlockSkeleton rows={2} />
        </div>
      </div>
    </div>
  );
}

function BlockSkeleton({ rows }: { rows: number }) {
  return (
    <Card className="gap-4">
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
