import { Skeleton } from "@/components/ui/skeleton";

/** Skeleton fullscreen del planner: barra superiore + sezioni giorno. */
export default function KanbanMobileLoading() {
  return (
    <div className="flex h-dvh flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Skeleton className="h-6 w-6 rounded-md" />
        <Skeleton className="h-4 w-36" />
        <div className="ml-auto flex items-center gap-1.5">
          <Skeleton className="h-6 w-6 rounded-md" />
          <Skeleton className="h-6 w-10 rounded-md" />
          <Skeleton className="h-6 w-6 rounded-md" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-lg flex-1 space-y-6 px-4 pt-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-4/5 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
