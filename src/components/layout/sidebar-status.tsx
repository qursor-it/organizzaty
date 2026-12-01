"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { HardDrive } from "lucide-react";

import { useCollabStatus, type CollabStatus } from "@/components/editor/collab-status-provider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRome } from "@/lib/datetime";
import { formatBytes } from "@/lib/format-size";
import { TONE_DOT_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

export interface SidebarStatusProps {
  /** Null senza permesso di lettura sugli allegati. */
  storage: { totalBytes: number; quotaBytes: number | null } | null;
  version: string;
}

interface Indicator {
  dot: string;
  /** Testo nella fascia; colorato solo quando qualcosa non va. */
  label: string;
  labelClass?: string;
  /** Frase completa: tooltip e pallino della sidebar a icone. */
  title: string;
}

const COLLAB: Record<CollabStatus, Indicator> = {
  online: {
    dot: TONE_DOT_CLASS.success,
    label: "Collaborazione attiva",
    title: "Il servizio di editing collaborativo in tempo reale è raggiungibile.",
  },
  offline: {
    dot: TONE_DOT_CLASS.warning,
    label: "Collaborazione offline",
    labelClass: "text-amber-600 dark:text-amber-400",
    title:
      "Il servizio di editing collaborativo non è raggiungibile: gli editor useranno il salvataggio classico finché non torna disponibile.",
  },
  connecting: {
    dot: "bg-muted-foreground/50 animate-pulse",
    label: "Collaborazione…",
    title: "Verifica in corso della raggiungibilità del servizio di editing collaborativo.",
  },
};

const NETWORK_ONLINE: Indicator = {
  dot: TONE_DOT_CLASS.success,
  label: "Online",
  title: "Il dispositivo è connesso a internet.",
};
const NETWORK_OFFLINE: Indicator = {
  dot: TONE_DOT_CLASS.danger,
  label: "Offline",
  labelClass: "text-rose-600 dark:text-rose-400",
  title: "Il dispositivo non è connesso a internet.",
};

function subscribeNetwork(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Adesso, ricontrollato ogni minuto: a mezzanotte la data cambia da sé. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Dot({ className }: { className: string }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", className)} />;
}

function Status({ indicator }: { indicator: Indicator }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("flex items-center gap-1.5 select-none", indicator.labelClass)}>
          <Dot className={indicator.dot} />
          {indicator.label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-64">
        {indicator.title}
      </TooltipContent>
    </Tooltip>
  );
}

/** Riga cliccabile etichetta → valore, con lo stesso hover delle voci di menu. */
function LinkRow({ href, icon, label, value }: { href: string; icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <Link
      href={href}
      className="-mx-2 flex h-6 items-center gap-2 rounded-md px-2 transition-colors hover:bg-foreground/5 hover:text-sidebar-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      <span className="truncate">{label}</span>
      <span className="ml-auto shrink-0 tabular-nums text-sidebar-foreground">{value}</span>
    </Link>
  );
}

function StorageBar({ totalBytes, quotaBytes }: { totalBytes: number; quotaBytes: number }) {
  const pct = Math.min(100, (totalBytes / quotaBytes) * 100);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="progressbar"
          aria-label="Spazio usato"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-0.5 block h-1 overflow-hidden rounded-full bg-foreground/10 dark:bg-white/15"
        >
          {/* Sotto l'1% niente riempimento: un puntino sembrerebbe un difetto. */}
          {pct >= 1 ? (
            <span
              className={cn(
                "block h-full rounded-full",
                pct >= 95 ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-foreground/50",
              )}
              style={{ width: `${pct}%` }}
            />
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">
        {pct < 1 ? "Meno dell'1% della quota usato" : `${Math.round(pct)}% della quota usato`}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Riquadro di stato in fondo alla sidebar (nel `SidebarFooter`, quindi fermo
 * mentre il menu scorre). Tono calmo quando va tutto bene: il colore compare
 * solo sulle anomalie. Con la sidebar a icone resta un pallino, lo stato
 * peggiore tra rete e collaborazione.
 */
export function SidebarStatus({ storage, version }: SidebarStatusProps) {
  const now = useNow();
  const collab = COLLAB[useCollabStatus()];
  const online = useSyncExternalStore(
    subscribeNetwork,
    () => navigator.onLine,
    () => true,
  );
  const network = online ? NETWORK_ONLINE : NETWORK_OFFLINE;
  const worst = !online ? network : collab !== COLLAB.online ? collab : network;

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* Sidebar a icone: il giorno del mese, con lo stato come pallino nell'angolo. */}
          <div
            className="relative mx-auto my-2 hidden size-8 items-center justify-center rounded-md border border-sidebar-border bg-sidebar text-sm font-semibold text-sidebar-foreground tabular-nums group-data-[collapsible=icon]:flex dark:border-white/15"
            aria-label={worst.title}
          >
            <span suppressHydrationWarning>{formatRome(now, { day: "numeric" })}</span>
            <Dot className={cn(worst.dot, "absolute -top-1 -right-1 size-2.5 ring-2 ring-sidebar")} />
          </div>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64">
          <span className="block font-medium first-letter:uppercase" suppressHydrationWarning>
            {formatRome(now, { weekday: "long", day: "numeric", month: "long" })}
          </span>
          {worst.title}
        </TooltipContent>
      </Tooltip>

      <div className="flex flex-col gap-2 px-4 pt-3 pb-4 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
        <div className="flex items-center justify-between gap-2">
          {/* suppressHydrationWarning: server e browser possono stare a cavallo della mezzanotte. */}
          <span
            className="min-w-0 truncate text-sm font-semibold text-sidebar-foreground first-letter:uppercase"
            suppressHydrationWarning
          >
            {formatRome(now, { weekday: "long", day: "numeric", month: "long" })}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="shrink-0 cursor-default rounded border border-sidebar-border px-1.5 py-px text-[10px] font-medium tracking-wide dark:border-white/15">
                v{version}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">Versione {version}</TooltipContent>
          </Tooltip>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Status indicator={collab} />
          <Status indicator={network} />
        </div>

        {storage ? (
          <div className="flex flex-col gap-1">
            {storage ? (
              <LinkRow
                href="/dashboard/file"
                icon={<HardDrive />}
                label="Storage"
                value={
                  <>
                    {formatBytes(storage.totalBytes)}
                    {storage.quotaBytes ? (
                      <span className="text-muted-foreground"> / {formatBytes(storage.quotaBytes)}</span>
                    ) : null}
                  </>
                }
              />
            ) : null}
            {storage?.quotaBytes ? (
              <StorageBar totalBytes={storage.totalBytes} quotaBytes={storage.quotaBytes} />
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
