import type { ReactNode } from "react";
import { PRODUCT_NAME } from "@/lib/product";

/** Guscio minimo della pagina di blocco: niente sidebar ne' dati dell'azienda. */
export default function BloccoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col items-center gap-6 bg-muted/30 p-4 pt-12 md:pt-20">
      <p className="text-sm font-semibold tracking-tight text-muted-foreground">{PRODUCT_NAME}</p>
      <main className="w-full max-w-xl">{children}</main>
    </div>
  );
}
