import { Skeleton } from "@/components/ui/skeleton";

/**
 * Scheletro della pagina pubblica di proposta call (nessun layout dashboard
 * sopra: stessa struttura centrata a card della pagina reale).
 */
export default function PublicCallProposalLoading() {
  return (
    <main className="flex min-h-svh flex-col items-center bg-muted/40 px-4 py-8 sm:justify-center sm:py-12">
      <div className="w-full max-w-md space-y-6">
        <header className="flex flex-col items-center gap-2">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-4 w-24" />
        </header>

        <section className="space-y-6 rounded-2xl border bg-background p-5 shadow-sm sm:p-6">
          <div className="space-y-2">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-4 w-full" />
          </div>
          <div className="space-y-4">
            <div className="space-y-1">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
            <Skeleton className="h-11 w-full" />
          </div>
        </section>
      </div>
    </main>
  );
}
