"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { ChevronRight } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar";
import type { NavGroup, NavItem } from "@/navigation/sidebar-items";

interface NavMainProps {
  items: NavGroup[];
  /** Contatori per url di voce (es. le attività di oggi); 0 o assente = nessun badge. */
  badges?: Record<string, number>;
}

export function NavMain({ items, badges = {} }: NavMainProps) {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const prevPathname = useRef(pathname);

  // Su mobile la sidebar vive dentro uno Sheet che monta/smonta il contenuto a
  // ogni apertura: chiudere "al mount" la richiuderebbe appena aperta. Chiudiamo
  // quindi solo dopo un reale cambio di pagina (prima naviga, poi chiude).
  useEffect(() => {
    if (prevPathname.current === pathname) return;
    prevPathname.current = pathname;
    if (isMobile) setOpenMobile(false);
  }, [pathname, isMobile, setOpenMobile]);

  const isActive = (item: NavItem): boolean => {
    const url = item.activePrefix ?? item.url;
    const self = url !== undefined && (pathname === url || pathname.startsWith(url + "/"));
    if (item.subItems?.length) {
      return self || item.subItems.some(isActive);
    }
    return self;
  };

  return (
    <>
      {items.map((group) => (
        <SidebarGroup key={group.id} className="py-1">
          {group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
          <SidebarGroupContent>
            <SidebarMenu>
              {group.items.map((item) => {
                if (!item.subItems) {
                  return (
                    <SidebarMenuItem key={item.title}>
                      <SidebarMenuButton asChild isActive={isActive(item)} tooltip={item.title}>
                        <Link href={item.url ?? "#"}>
                          {item.icon && <item.icon />}
                          <span>{item.title}</span>
                        </Link>
                      </SidebarMenuButton>
                      {item.url && badges[item.url] ? (
                        <SidebarMenuBadge aria-label={`${badges[item.url]} da fare`}>{badges[item.url]}</SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                }

                if (!item.url) {
                  return (
                    <NavGroupItem
                      key={item.title}
                      item={item}
                      subItems={item.subItems}
                      active={isActive(item)}
                      isActive={isActive}
                    />
                  );
                }

                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild isActive={isActive(item)} tooltip={item.title}>
                      <Link href={item.url}>
                        {item.icon && <item.icon />}
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                    <Collapsible defaultOpen={isActive(item)} className="group/collapsible">
                      <CollapsibleTrigger asChild>
                        {/* Bersaglio a piena altezza della voce: quello di default (20px) è troppo piccolo. */}
                        <SidebarMenuAction aria-label={`Espandi ${item.title}`} className="top-0 right-0 w-8">
                          <ChevronRight className="transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                        </SidebarMenuAction>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <NavSubItems items={item.subItems} isActive={isActive} />
                      </CollapsibleContent>
                    </Collapsible>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  );
}

function NavSubItems({
  items,
  isActive,
}: {
  items: NavItem[];
  isActive: (item: NavItem) => boolean;
}) {
  return (
    <SidebarMenuSub>
      {items.map((sub) => (
        <SidebarMenuSubItem key={sub.title}>
          <SidebarMenuSubButton asChild isActive={isActive(sub)}>
            <Link href={sub.url ?? "#"}>
              {sub.icon && <sub.icon />}
              <span>{sub.title}</span>
            </Link>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      ))}
    </SidebarMenuSub>
  );
}

/**
 * Voce madre senza pagina (es. "Contatti"): tutta la riga apre e chiude le
 * sottovoci. Con la barra ridotta a icone le sottovoci non hanno posto, quindi
 * l'icona apre un menu a tendina con le stesse voci.
 */
function NavGroupItem({
  item,
  subItems,
  active,
  isActive,
}: {
  item: NavItem;
  subItems: NavItem[];
  active: boolean;
  isActive: (item: NavItem) => boolean;
}) {
  const { state, isMobile } = useSidebar();

  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton isActive={active} aria-label={item.title}>
              {item.icon && <item.icon />}
              <span>{item.title}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-48">
            <DropdownMenuLabel>{item.title}</DropdownMenuLabel>
            {subItems.map((sub) => (
                <DropdownMenuItem key={sub.title} asChild>
                  <Link href={sub.url ?? "#"}>
                    {sub.icon && <sub.icon />}
                    <span>{sub.title}</span>
                  </Link>
                </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible asChild defaultOpen={active} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          {/* Aperta, la sottovoce attiva è già evidenziata: la madre no, per non doppiare.
              Niente tooltip: a barra ridotta questa variante non si monta (c'è la tendina). */}
          <SidebarMenuButton>
            {item.icon && <item.icon />}
            <span>{item.title}</span>
            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <NavSubItems items={subItems} isActive={isActive} />
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}
