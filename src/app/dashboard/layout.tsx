import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarRange } from "lucide-react";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { NavUser } from "@/components/layout/nav-user";
import { HostedFeaturesProvider } from "@/components/hosted-features";
import { ReadOnlyProvider } from "@/components/read-only/read-only-context";
import { ThemeSync } from "@/components/theme-sync";
import { CollabStatusProvider } from "@/components/editor/collab-status-provider";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { LOCKED_PAGE_PATH } from "@/lib/action-result";
import { getCurrentUser } from "@/lib/auth";
import { hasSupportCookie } from "@/lib/auth/request-organization";
import { SUPPORT_EXIT_PATH } from "@/modules/support/support.constants";
import { resolveEffectiveAccess } from "@/lib/access-control/core";
import { hasFeature } from "@/lib/edition";
import { isPlatformAdmin } from "@/lib/platform/platform-admin";
import { canViewFileManager } from "@/modules/attachments/attachment.permissions";
import { getStorageTotal } from "@/modules/attachments/attachment.service";
import { isOwner } from "@/lib/permissions";
import { PRODUCT_NAME } from "@/lib/product";
import { resolveTheme } from "@/lib/theme/resolve";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { unreadCount } from "@/modules/notifications/notification.service";
import { getSettings } from "@/modules/settings/settings.service";
import { getProfile } from "@/modules/users/user.service";
import type { NavAccess } from "@/navigation/sidebar-items";

import pkg from "../../../package.json";

import { CommandPalette } from "./_components/command-palette/command-palette";
import { NotificationBell } from "./_components/notification-bell";
import { LockedWatcher } from "./_components/locked-watcher";
import { RefreshOnFocus } from "./_components/refresh-on-focus";
import { SupportBanner } from "./_components/support-banner";
import { countDueActivities } from "@/modules/activities/activity.service";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const actor = await getCurrentUser();
  // Un cookie di supporto che non regge piu' (consenso scaduto o revocato) lo cancella la rotta di uscita:
  // le pagine non possono toccare i cookie.
  if (actor && actor.via !== "support" && (await hasSupportCookie())) redirect(SUPPORT_EXIT_PATH);
  // Prova finita, azienda sospesa o in cancellazione: tutte le pagine della dashboard
  // portano alla pagina di blocco, che sta fuori da questo layout (src/app/(blocco),
  // raggiunta da /dashboard/bloccato con una rewrite in next.config.ts). Le rotte di export
  // e di download sono API, non passano di qui.
  // La sessione di supporto no: legge anche un'azienda bloccata, ed e' in sola lettura per costruzione.
  if (actor && actor.via !== "support" && !(await getEntitlements(actor.organizationId)).writable) redirect(LOCKED_PAGE_PATH);
  // `actor` porta già id/name/email dalla stessa query di getCurrentUser:
  // niente bisogno di un'altra lettura per il menu account (era getUserSidebarInfo,
  // una query per ottenere campi già in mano).
  const navUser = actor
    ? { id: actor.id, name: actor.name, email: actor.email }
    : null;
  // Link "Pannello": una query indicizzata, solo per chi ha la riga in PlatformAdmin.
  const showPlatformPanel = actor ? await isPlatformAdmin(actor.id) : false;
  const [settings, profile, unread, storage, dueActivities] = await Promise.all([
    actor ? getSettings() : Promise.resolve(null),
    actor ? getProfile(actor, actor.id) : Promise.resolve(null),
    actor ? unreadCount(actor) : Promise.resolve(0),
    actor && canViewFileManager(actor) ? getStorageTotal(actor) : Promise.resolve(null),
    // Badge di "Attività": due conteggi indicizzati sulle sole attività dell'utente.
    actor ? countDueActivities(actor) : Promise.resolve(0),
  ]);
  const theme = resolveTheme({
    isAuthenticated: Boolean(actor),
    userPreferred: profile?.preferredTheme,
    appDefault: settings?.defaultTheme,
  });
  // Sidebar e palette si filtrano sugli stessi permessi (isNavAllowed): le
  // voci senza accesso non si mostrano (le pagine mostrerebbero comunque
  // "Accesso negato", ma il link non ha motivo di esserci).
  const navAccess: NavAccess = {
    isOwner: actor ? isOwner(actor) : false,
    moduleAccess: actor ? resolveEffectiveAccess(actor) : {},
  };

  return (
    // Sessione di supporto = sola lettura: i controlli di scrittura si mostrano spenti con la ragione.
    // E' comodita' di interfaccia, la garanzia sono middleware, permessi e RLS.
    <HostedFeaturesProvider value={{ planLimits: hasFeature("planLimits") }}>
    <ReadOnlyProvider readOnly={actor?.via === "support"}>
    <SidebarProvider>
      {actor?.via === "support" && actor.support ? (
        <>
          <SupportBanner organizationName={actor.support.organizationName} until={actor.support.until} />
          <div aria-hidden className="h-9 shrink-0" />
        </>
      ) : null}
      <ThemeSync theme={theme} />
      <RefreshOnFocus />
      <LockedWatcher />
      {/* Il provider avvolge anche la sidebar: lo stato della collaborazione si
          legge nel riquadro in fondo al menu. */}
      <CollabStatusProvider>
        <AppSidebar
          brand={{ name: settings?.brandName ?? PRODUCT_NAME, website: settings?.brandWebsite ?? null }}
          access={navAccess}
          badges={{ "/dashboard/attivita": dueActivities }}
          status={{
            storage,
            version: pkg.version,
          }}
        />
        {/* Le pagine sono incolonnate a 1536px per non stiracchiare testo e
            tabelle su schermi molto larghi. Una board però vuole ogni pixel: la
            pagina lo dichiara con `data-full-width` sul proprio elemento radice
            e qui cade il tetto, sia per la barra in alto sia per il contenuto,
            così restano allineati. Attributo e non elenco di rotte: viaggia con
            la pagina e non si disallinea quando una rotta viene rinominata. */}
        <SidebarInset className="[&:has([data-full-width])_[data-page-shell]]:max-w-none">
            <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 transition-[width,height] ease-linear md:px-6">
              <div data-page-shell className="mx-auto flex w-full max-w-[1536px] items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <SidebarTrigger className="-ml-1" />
                  <Separator orientation="vertical" className="mx-1 hidden h-4 sm:block" />
                  {actor ? (
                    <CommandPalette {...navAccess} />
                  ) : null}
                  {/* Rientro nella vista mobile planner (che su telefono è la landing). */}
                  <Link
                    href="/kanban/mobile"
                    aria-label="Vista mobile"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden"
                  >
                    <CalendarRange className="size-4" />
                  </Link>
                </div>
                {actor && actor.via !== "support" ? <NotificationBell initialUnread={unread} /> : null}
                {navUser ? <NavUser user={navUser} showPlatformPanel={showPlatformPanel} /> : null}
              </div>
            </header>
            <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">
              <div data-page-shell className="mx-auto w-full max-w-[1536px]">{children}</div>
            </main>
        </SidebarInset>
      </CollabStatusProvider>
    </SidebarProvider>
    </ReadOnlyProvider>
    </HostedFeaturesProvider>
  );
}
