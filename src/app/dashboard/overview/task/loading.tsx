import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

function MetricCardSkeleton() {
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="space-y-2">
        <Skeleton className="size-6 rounded" />
        <Skeleton className="h-4 w-20" />
      </CardHeader>
      <CardContent className="space-y-1">
        <Skeleton className="h-7 w-12" />
        <Skeleton className="h-3 w-24" />
      </CardContent>
    </Card>
  );
}

function TaskGroupCardSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
      </CardHeader>
      <CardContent className="space-y-2">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Scheletro della dashboard operativa (task), gemella di quella dati: la
 * dashboard dati ha già `overview/loading.tsx`, ereditato di default da
 * questa rotta figlia — ma con una forma diversa (KPI economiche invece che
 * di task), quindi serve uno scheletro proprio.
 */
export default function TaskOverviewLoading() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <MetricCardSkeleton key={i} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4 xl:col-span-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <TaskGroupCardSkeleton key={i} />
          ))}
        </div>
        <TaskGroupCardSkeleton rows={4} />
      </div>
    </div>
  );
}
