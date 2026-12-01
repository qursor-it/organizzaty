import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { NavUser } from "@/components/layout/nav-user";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";
import { PlatformSidebar } from "./_components/platform-sidebar";

export const metadata = { title: "Pannello della piattaforma", robots: { index: false } };

const LINKS = [
  { href: "/piattaforma", label: "Aziende" },
  { href: "/piattaforma/piani", label: "Fasce e impostazioni" },
  { href: "/piattaforma/registro", label: "Registro" },
  { href: "/piattaforma/sicurezza", label: "Sicurezza" },
];

/**
 * Il cancello del pannello: ogni pagina di `/piattaforma` passa di qui, e `requirePlatformAdmin`
 * risponde 404 (mai 401 o 403) a chiunque non sia un amministratore con TOTP verificato.
 */
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  await dropDeadSupportCookie("/piattaforma");
  const admin = await requirePlatformAdmin();
  return (
    <SidebarProvider>
      <PlatformSidebar links={LINKS} />
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 transition-[width,height] ease-linear md:px-6">
          <div data-page-shell className="mx-auto flex w-full max-w-[1536px] items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mx-1 hidden h-4 sm:block" />
              <Badge variant="outline" className="gap-1 font-normal">
                <ShieldCheck className="size-3" />
                Pannello della piattaforma
              </Badge>
            </div>
            <NavUser user={{ id: admin.id, name: admin.name, email: admin.email }} showPlatformPanel={false} />
          </div>
        </header>
        <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">
          <div data-page-shell className="mx-auto w-full max-w-[1536px] space-y-6">
            {children}
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
