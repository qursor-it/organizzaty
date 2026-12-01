import { NotFoundFallback } from "@/components/errors/not-found-fallback";

/** 404 fuori dal dashboard (link pubblici, indirizzi sconosciuti): niente sidebar. */
export default function RootNotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center">
      <NotFoundFallback />
    </main>
  );
}
