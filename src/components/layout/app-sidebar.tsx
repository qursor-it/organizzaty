"use client";

import Image from "next/image";
import Link from "next/link";

import { Plus } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { isNavAllowed, sidebarItems, type NavAccess, type NavItem } from "@/navigation/sidebar-items";

import { NavMain } from "./nav-main";
import { SidebarStatus, type SidebarStatusProps } from "./sidebar-status";

interface AppSidebarBrand {
  name: string;
  /** Se valorizzato, il nome del brand diventa un link al sito (vedi impostazioni). */
  website: string | null;
}

const DEFAULT_BRAND: AppSidebarBrand = { name: "Organizzaty", website: null };

/**
 * Intestazione della barra laterale: icona e nome del brand.
 *
 * Sono due bersagli distinti — l'icona torna alla dashboard, il nome apre il
 * sito quando è configurato — quindi qui non si usa `SidebarMenuButton`, che
 * renderizza un `<button>`: un `<a>` dentro un `<button>` non è HTML valido.
 * Le classi replicano quelle del bottone `size="lg"`, compreso il
 * comportamento in modalità icona.
 */
function BrandHeader({ brand }: { brand: AppSidebarBrand }) {
  return (
    <div className="flex h-12 w-full items-center gap-2 overflow-hidden rounded-md p-2 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!">
      <Link
        href="/dashboard"
        aria-label="Vai alla dashboard"
        className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg"
      >
        <Image
          src="/logo-icon.svg"
          alt=""
          width={32}
          height={32}
          className="rounded-lg"
        />
      </Link>
      {brand.website ? (
        <a
          href={brand.website}
          target="_blank"
          rel="noreferrer noopener"
          title={brand.website}
          className="truncate text-sm font-semibold underline-offset-4 hover:underline group-data-[collapsible=icon]:hidden"
        >
          {brand.name}
        </a>
      ) : (
        <span className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
          {brand.name}
        </span>
      )}
    </div>
  );
}

export function AppSidebar({
  brand,
  access,
  status,
  badges,
  ...props
}: {
  brand?: AppSidebarBrand;
  /** Contatori delle voci per url (vedi NavMain). */
  badges?: Record<string, number>;
  status: SidebarStatusProps;
  /**
   * Permessi dell'utente, decisi dal layout server: le voci restano statiche in
   * sidebar-items, la visibilità è per-richiesta (stesso filtro della palette).
   */
  access: NavAccess;
} & React.ComponentProps<typeof Sidebar>) {
  const visibili = (items: NavItem[]): NavItem[] =>
    items.flatMap((i) => {
      if (isNavAllowed(i, access)) {
        if (!i.subItems) return [i];
        const subItems = visibili(i.subItems);
        // Voce madre senza pagina (es. "Contatti"): senza sottovoci non resta nulla da aprire.
        if (!i.url && subItems.length === 0) return [];
        return [{ ...i, subItems }];
      }
      // Voce madre negata (es. Impostazioni a chi vede solo Utenti): le
      // sottovoci permesse salgono al suo posto invece di sparire con lei.
      return i.subItems ? visibili(i.subItems) : [];
    });
  const gruppi = sidebarItems
    .map((g) => ({ ...g, items: visibili(g.items) }))
    .filter((g) => g.items.length > 0);
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <BrandHeader brand={brand ?? DEFAULT_BRAND} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-1">
        <SidebarGroup className="pb-1">
          <SidebarMenu>
            <SidebarMenuItem>
              {/* CTA "Quick Create" in stile Studio Admin: apre la command palette
                  (che include i comandi di creazione rapida). Vive nell'area
                  scrollabile (non nell'header) così scorre via col resto del menu
                  su liste lunghe, invece di restare fissa sopra. */}
              <SidebarMenuButton
                tooltip="Crea rapido"
                className="bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground active:bg-primary/90 active:text-primary-foreground data-[state=open]:bg-primary"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("hub:open-command-palette"))
                }
              >
                <Plus />
                <span>Crea rapido</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        <NavMain items={gruppi} badges={badges} />
        {/* Sfumatura in fondo all'area che scorre: il menu passa sotto la fascia di stato. */}
        <div aria-hidden className="pointer-events-none sticky bottom-0 h-6 shrink-0 bg-gradient-to-t from-sidebar" />
      </SidebarContent>
      {/* Fascia a sé, con bordo e tono propri: il menu scorre sopra, lei resta. */}
      <SidebarFooter className="gap-0 border-t border-sidebar-border bg-sidebar-accent/70 p-0 dark:border-white/10 dark:bg-white/[0.05]">
        <SidebarStatus {...status} />
      </SidebarFooter>
    </Sidebar>
  );
}
