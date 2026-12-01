import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { currentOrganizationIdOrNull, withOrganization } from "@/lib/organization-context";
import { anonymousBrandOrganizationId } from "@/lib/platform/public-brand";
import { PRODUCT_NAME } from "@/lib/product";
import { getPublicBrand } from "@/modules/settings/settings.service";

import "./globals.css";

// Favicon e icona Apple sono file di questa cartella (icon.svg,
// apple-icon.png): il logo di Organizzaty, lo stesso di public/logo-icon.svg.
// iOS non renderizza SVG come apple-touch-icon, da qui il PNG.

/**
 * Il titolo è il nome del prodotto; la descrizione dice di chi è il centro
 * operativo, col nome brand delle impostazioni (chi emette i preventivi).
 * `getSettings` è memoizzata per richiesta, quindi nelle pagine che già
 * leggono le impostazioni non aggiunge query. Se il database non risponde si
 * ripiega su un nome fisso: la descrizione non deve impedire il render della
 * pagina (compreso il login, da cui si passa per risolvere il problema).
 */
export async function generateMetadata(): Promise<Metadata> {
  let brandName: string = PRODUCT_NAME;
  try {
    // L'azienda della richiesta o, nelle pagine anonime, quella dell'unica
    // azienda del database. Con più aziende non c'è un brand giusto: il prodotto.
    const organizationId = (await currentOrganizationIdOrNull()) ?? (await anonymousBrandOrganizationId());
    if (organizationId) brandName = (await withOrganization(organizationId, getPublicBrand)).name;
  } catch (error) {
    console.error("[layout] lettura del brand per il titolo fallita:", error);
  }
  return {
    title: PRODUCT_NAME,
    description: `${PRODUCT_NAME}, il centro operativo di ${brandName}`,
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="it" suppressHydrationWarning>
      <body className={`${GeistSans.className} antialiased`}>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
          <TooltipProvider>
            {children}
            <Toaster />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
