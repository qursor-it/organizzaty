import { Skeleton } from "@/components/ui/skeleton";
import { PageHeaderSkeleton } from "../_components/page-skeletons";

/** Stessa forma della casella: lista a sinistra, email aperta a destra. */
export default function Loading() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton action />
      <div className="overflow-hidden rounded-xl border lg:grid lg:h-[calc(100svh-11.5rem)] lg:min-h-[480px] lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
        <div className="space-y-3 p-3 lg:border-r">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
        <div className="space-y-4 p-6 max-lg:hidden">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    </div>
  );
}
