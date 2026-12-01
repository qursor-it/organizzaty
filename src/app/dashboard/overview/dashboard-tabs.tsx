"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, ListTodo, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/dashboard/overview/task", label: "Task", icon: ListTodo },
  { href: "/dashboard/overview", label: "Dati", icon: BarChart3 },
] as const;

/** Icona sostituita da una rotella mentre la navigazione è in corso. */
function TabIcon({ icon: Icon }: { icon: typeof ListTodo }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <Loader2 className="size-3.5 animate-spin" aria-label="Caricamento" />
  ) : (
    <Icon className="size-3.5" />
  );
}

/**
 * Interruttore fra le due dashboard: quella operativa (task) e quella
 * gestionale (dati). Stesso segmented-control delle tab Board/Archivio della
 * kanban — Link semplici, non Radix Tabs: qui si naviga fra due pagine, non si
 * mostra e nasconde contenuto già caricato.
 *
 * Quale delle due si apre da /dashboard lo decide il profilo
 * (`defaultDashboard`), non questo componente.
 */
export function DashboardTabs() {
  const pathname = usePathname();

  return (
    <div className="inline-flex h-9 w-fit shrink-0 items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground">
      {ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={cn(
            "inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-all",
            pathname === item.href
              ? "bg-background text-foreground shadow-sm"
              : "text-foreground/60 hover:text-foreground",
          )}
        >
          <TabIcon icon={item.icon} />
          {item.label}
        </Link>
      ))}
    </div>
  );
}
