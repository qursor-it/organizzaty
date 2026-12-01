"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Layers, LayoutDashboard, ScrollText, ShieldCheck, type LucideIcon } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

export interface PlatformLink {
  href: string;
  label: string;
}

/** Le icone stanno qui e non nelle prop: un componente non attraversa il confine server/client. */
const ICONS: Record<string, LucideIcon> = {
  "/piattaforma": Building2,
  "/piattaforma/piani": Layers,
  "/piattaforma/registro": ScrollText,
  "/piattaforma/sicurezza": ShieldCheck,
};

function isActive(pathname: string, href: string) {
  if (href === "/piattaforma") return pathname === href || pathname.startsWith("/piattaforma/aziende");
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Stessa anatomia della sidebar della dashboard: logo che torna alla dashboard, un gruppo di voci, uscita in fondo. */
export function PlatformSidebar({ links }: { links: PlatformLink[] }) {
  const pathname = usePathname();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <div className="flex h-12 w-full items-center gap-2 overflow-hidden rounded-md p-2 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!">
              <Link
                href="/dashboard"
                aria-label="Vai alla dashboard"
                className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg"
              >
                <Image src="/logo-icon.svg" alt="" width={32} height={32} className="rounded-lg" />
              </Link>
              <span className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
                Organizzaty
              </span>
            </div>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-1">
        <SidebarGroup>
          <SidebarGroupLabel>Piattaforma</SidebarGroupLabel>
          <SidebarMenu>
            {links.map((l) => {
              const Icon = ICONS[l.href] ?? Building2;
              const active = isActive(pathname, l.href);
              return (
                <SidebarMenuItem key={l.href}>
                  <SidebarMenuButton asChild isActive={active} tooltip={l.label}>
                    <Link href={l.href} aria-current={active ? "page" : undefined}>
                      <Icon />
                      <span>{l.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Torna alla dashboard">
              <Link href="/dashboard">
                <LayoutDashboard />
                <span>Torna alla dashboard</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
