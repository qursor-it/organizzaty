"use client";

import Link, { useLinkStatus } from "next/link";
import { Archive, Columns3, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { value: "board", label: "Board", icon: Columns3 },
  { value: "archive", label: "Archivio", icon: Archive },
] as const;

/**
 * Icona della tab, sostituita da una rotella mentre la navigazione è in corso.
 *
 * Serve per il caso che lo scheletro non copre: quando la pagina è già nella
 * cache del router non c'è attesa del server, ma disegnare una board da
 * qualche centinaio di card costa comunque quasi un secondo — e in quel
 * tempo, senza questo, il click sembra non aver fatto niente. `useLinkStatus`
 * vale solo dentro il `Link` a cui si riferisce, quindi vive in un
 * sottocomponente.
 */
function TabIcon({ icon: Icon }: { icon: typeof Columns3 }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Caricamento" />
  ) : (
    <Icon className="h-3.5 w-3.5" />
  );
}

/**
 * Tab Board/Archivio della board kanban: navigazione via Link (view=archive
 * nell'URL). Stile segmented-control (stessa estetica di TabsList/TabsTrigger)
 * ma senza il primitive Radix Tabs — qui non ci sono TabsContent da
 * controllare, solo navigazione tra pagine, quindi bastano Link semplici.
 */
export function KanbanViewTabs({
  basePath,
  workspaceId,
  view,
}: {
  basePath: string;
  workspaceId: string;
  view: "board" | "archive";
}) {
  return (
    <div className="inline-flex h-9 w-fit items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground">
      {ITEMS.map((item) => (
        <Link
          key={item.value}
          aria-current={view === item.value ? "page" : undefined}
          href={`${basePath}?workspace=${workspaceId}${item.value === "archive" ? "&view=archive" : ""}`}
          className={cn(
            "inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium whitespace-nowrap transition-all",
            view === item.value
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
