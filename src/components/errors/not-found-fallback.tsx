import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Ordi } from "@/components/ordi";

/**
 * Resa comune delle pagine 404 (`app/not-found.tsx`, `app/dashboard/not-found.tsx`),
 * sullo stesso stampo di `ErrorFallback` al posto della pagina di default di Next.
 */
export function NotFoundFallback() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <Ordi mood="confuso" />
      <div className="space-y-1">
        <p className="text-base font-medium">Pagina non trovata</p>
        <p className="text-sm text-muted-foreground">
          L&apos;indirizzo non esiste oppure l&apos;elemento è stato eliminato.
        </p>
      </div>
      <Button asChild>
        <Link href="/dashboard">Torna alla dashboard</Link>
      </Button>
    </div>
  );
}
