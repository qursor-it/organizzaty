"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Search,
  Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FilterBar,
  FilterSearchInput,
  FilterSelect,
  useApplyFilter,
} from "@/app/dashboard/_components/filter-bar";
import { EmptyState } from "@/app/dashboard/_components/empty-state";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type {
  EmailAccountData,
  EmailListItem,
} from "@/modules/email-accounts/email-account.types";
import { dayGroupLabel, listTimeLabel } from "./email-format";

export interface InboxFilters {
  q?: string;
  dir?: "in" | "out";
  match?: "todo";
  account?: string;
}

/** Nome da mostrare per la controparte della riga. */
export function counterpartLabel(email: EmailListItem): string {
  if (email.direction === "inbound") {
    return email.fromName ?? email.fromAddress ?? "Mittente sconosciuto";
  }
  return email.counterpart ?? email.toAddresses ?? "Destinatario sconosciuto";
}

export function DirectionIcon({
  direction,
  className,
}: {
  direction: EmailListItem["direction"];
  className?: string;
}) {
  const inbound = direction === "inbound";
  const Icon = inbound ? ArrowDownLeft : ArrowUpRight;
  return (
    <Icon
      role="img"
      aria-label={inbound ? "Ricevuta" : "Inviata"}
      className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
    />
  );
}

/** Chip del collegamento: neutro se c'è, ambra "Da collegare" se manca. */
export function EntityChip({ email, className }: { email: EmailListItem; className?: string }) {
  const name = email.clientId ? email.clientName : email.leadId ? email.leadName : null;
  if (email.clientId || email.leadId) {
    const Icon = email.clientId ? Building2 : Target;
    return (
      <Badge
        variant="outline"
        className={cn("min-w-0 gap-1 font-medium", SOFT_TONE_CLASS.neutral, className)}
      >
        <Icon className="size-3" />
        <span className="truncate">{name ?? "Scheda"}</span>
      </Badge>
    );
  }
  if (!email.linkCandidate) return null;
  return (
    <Badge variant="outline" className={cn("gap-1 font-medium", SOFT_TONE_CLASS.warning, className)}>
      <CircleDashed className="size-3" />
      Da collegare
    </Badge>
  );
}

type TabValue = "all" | "in" | "out" | "todo";

function InboxTabs({ filters, unmatchedTotal }: { filters: InboxFilters; unmatchedTotal: number }) {
  const apply = useApplyFilter();
  const value: TabValue = filters.match === "todo" ? "todo" : (filters.dir ?? "all");
  return (
    <Tabs
      value={value}
      onValueChange={(v) =>
        apply({
          dir: v === "in" || v === "out" ? v : undefined,
          match: v === "todo" ? "todo" : undefined,
        })
      }
    >
      <TabsList className="w-full">
        <TabsTrigger value="all">Tutte</TabsTrigger>
        <TabsTrigger value="in">Ricevute</TabsTrigger>
        <TabsTrigger value="out">Inviate</TabsTrigger>
        <TabsTrigger value="todo">
          Da collegare
          {unmatchedTotal > 0 ? (
            <span
              className={cn(
                "rounded-full border px-1.5 text-xs tabular-nums",
                SOFT_TONE_CLASS.warning,
              )}
            >
              {unmatchedTotal}
            </span>
          ) : null}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

function Pagination({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  const href = (p: number) => {
    const params = new URLSearchParams(searchParams.toString());
    if (p > 1) params.set("page", String(p));
    else params.delete("page");
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {first > total ? `0 di ${total}` : `${first}–${last} di ${total}`}
      </span>
      <div className="flex items-center gap-1">
        {page > 1 ? (
          <Button variant="ghost" size="icon-sm" asChild>
            <Link href={href(page - 1)} aria-label="Pagina precedente">
              <ChevronLeft />
            </Link>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" disabled aria-label="Pagina precedente">
            <ChevronLeft />
          </Button>
        )}
        {page < pages ? (
          <Button variant="ghost" size="icon-sm" asChild>
            <Link href={href(page + 1)} aria-label="Pagina successiva">
              <ChevronRight />
            </Link>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" disabled aria-label="Pagina successiva">
            <ChevronRight />
          </Button>
        )}
      </div>
    </div>
  );
}

function emptyCopy(filters: InboxFilters): { title: string; hint: string } {
  if (filters.q || filters.account || filters.dir) {
    return {
      title: "Nessuna email con questi filtri",
      hint: "Prova a cambiare la ricerca o il filtro.",
    };
  }
  if (filters.match === "todo") {
    return {
      title: "Nessuna email da collegare",
      hint: "Tutta la posta è abbinata a un cliente o a un lead.",
    };
  }
  return {
    title: "Nessuna email",
    hint: "Usa «Sincronizza» per scaricare la posta dei tuoi account.",
  };
}

export function EmailList({
  items,
  total,
  page,
  pageSize,
  unmatchedTotal,
  accounts,
  filters,
  selectedId,
  onSelect,
  now,
}: {
  items: EmailListItem[];
  total: number;
  page: number;
  pageSize: number;
  unmatchedTotal: number;
  accounts: EmailAccountData[];
  filters: InboxFilters;
  selectedId: string | null;
  onSelect: (id: string) => void;
  now: Date;
}) {
  const groups: { label: string; items: EmailListItem[] }[] = [];
  for (const item of items) {
    const label = dayGroupLabel(item.occurredAt, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }

  return (
    <div className="flex min-h-0 flex-col">
      <FilterBar className="gap-3 border-b p-3 sm:flex-col sm:flex-nowrap sm:items-stretch">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <FilterSearchInput
              paramKey="q"
              value={filters.q ?? ""}
              placeholder="Cerca oggetto, mittente, testo…"
              aria-label="Cerca email"
              className="h-9 pl-8"
            />
          </div>
          {accounts.length > 1 ? (
            <FilterSelect
              paramKey="account"
              value={filters.account ?? ""}
              placeholder="Tutti"
              ariaLabel="Account"
              options={accounts.map((a) => ({ value: a.id, label: a.label }))}
              className="h-9 w-32"
            />
          ) : null}
        </div>
        <InboxTabs filters={filters} unmatchedTotal={unmatchedTotal} />
      </FilterBar>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <EmptyState {...emptyCopy(filters)} />
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h3 className="sticky top-0 z-10 border-b bg-card/95 px-4 py-1.5 text-xs font-medium tracking-wide text-muted-foreground tabular-nums uppercase backdrop-blur">
                {group.label}
              </h3>
              <ul>
                {group.items.map((email) => {
                  const active = email.id === selectedId;
                  return (
                    <li key={email.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(email.id)}
                        aria-current={active ? "true" : undefined}
                        className={cn(
                          "relative block w-full cursor-pointer border-b px-4 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
                          active && "bg-muted hover:bg-muted",
                        )}
                      >
                        {active ? (
                          <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-primary" />
                        ) : null}
                        <span className="flex items-center gap-1.5">
                          <DirectionIcon direction={email.direction} />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            {email.direction === "inbound" ? null : (
                              <span className="font-normal text-muted-foreground">A: </span>
                            )}
                            {counterpartLabel(email)}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {listTimeLabel(email.occurredAt, now)}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-sm">
                          {email.subject ?? "(nessun oggetto)"}
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <EntityChip email={email} className="max-w-44 shrink-0" />
                          <span className="min-w-0 truncate text-xs text-muted-foreground">
                            {email.snippet}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>

      <Pagination page={page} pageSize={pageSize} total={total} />
    </div>
  );
}
