"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Inbox, Plus } from "lucide-react";
import { toast } from "sonner";
import { ResponsiveModal } from "@/components/ui/responsive-modal";
import { addDaysToKey, formatRome } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { ActivityItem, ActivityPage, AgendaDay } from "@/modules/activities/activity.types";
import { usePlannerDrag } from "@/app/kanban/mobile/use-planner-drag";
import { moveActivityAction, rescheduleOverdueAction } from "./actions";
import { ActivityDetail, type LinkOptions } from "./activity-detail";
import { ActivityRow, EventRow } from "./activity-rows";
import { dayLabel, dayRows, relativeDayLabel } from "./agenda";
import { QuickAdd } from "./quick-add";

const TABS = [
  { view: "today", label: "Oggi" },
  { view: "upcoming", label: "Prossimi 7 giorni" },
  { view: "inbox", label: "Posta in arrivo" },
  { view: "completed", label: "Completate" },
] as const;

/** Il pannello di dettaglio sta a destra solo se c'è spazio; altrimenti si apre in un modal. */
function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1280px)");
    const update = () => setWide(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return wide;
}

/** Indice d'inserimento in base alla y del rilascio (stesso criterio del planner). */
function dropIndexAt(selector: string, y: number): number {
  const rows = [...document.querySelectorAll(selector)];
  const i = rows.findIndex((row) => {
    const rect = row.getBoundingClientRect();
    return y < rect.top + rect.height / 2;
  });
  return i === -1 ? rows.length : i;
}

export function ActivitiesView({
  page,
  linked = null,
  options,
  canPromote = false,
}: {
  page: ActivityPage;
  /** Attività da aprire subito (deep-link `?a=<id>` dal Calendario). */
  linked?: ActivityItem | null;
  options: LinkOptions;
  /** Può creare task (serve per "Promuovi a task"). */
  canPromote?: boolean;
}) {
  const { view, todayKey } = page;
  const [selectedId, setSelectedId] = useState<string | null>(linked?.id ?? null);
  const [, startTransition] = useTransition();
  const wide = useWide();
  // Ricalcolato a ogni nuovo payload: serve a ingrigire gli eventi già finiti.
  const now = useMemo(() => new Date(), [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = [...page.overdue, ...page.days.flatMap((d) => d.activities), ...page.items];
  const selected = all.find((a) => a.id === selectedId) ?? (linked?.id === selectedId ? linked : null);

  const { drag, overKey, ghostRef, dragPosRef, onRowPointerDown } = usePlannerDrag({
    onDrop: (id, sectionKey, y) => {
      const rowsSelector = `[data-day-key="${sectionKey}"] [data-planner-task-id]:not([data-planner-task-id="${id}"])`;
      const index = dropIndexAt(rowsSelector, y);
      const ids = [...document.querySelectorAll(rowsSelector)].map((el) => el.getAttribute("data-planner-task-id")!);
      ids.splice(index, 0, id);
      startTransition(async () => {
        const res = await moveActivityAction(id, { dayKey: sectionKey === "" ? null : sectionKey, orderedIds: ids });
        if (!res.ok) toast.error(res.error);
      });
    },
    onTap: (id) => setSelectedId(id),
  });

  const rowProps = (a: ActivityItem, drop = true) => ({
    activity: a,
    todayKey,
    selected: a.id === selectedId,
    dragging: drag?.taskId === a.id,
    onSelect: setSelectedId,
    onPointerDown: drop ? onRowPointerDown : undefined,
  });

  const eventCount = page.days.reduce((n, d) => n + d.events.length, 0);
  const activityCount = page.overdue.length + page.days.reduce((n, d) => n + d.activities.length, 0);
  const header = {
    today: {
      title: "Oggi",
      sub: `${formatRome(new Date(`${todayKey}T12:00:00Z`), { weekday: "long", day: "numeric", month: "long" })} · ${activityCount} attività, ${eventCount} eventi`,
    },
    upcoming: {
      title: "Prossimi 7 giorni",
      sub: `${dayLabel(todayKey)} – ${dayLabel(addDaysToKey(todayKey, 6))}`,
    },
    inbox: { title: "Posta in arrivo", sub: "Attività senza data" },
    completed: { title: "Completate", sub: "Le ultime 100, dalla più recente" },
  }[view];

  const daySection = (day: AgendaDay, title: string, extraAdd: boolean) => {
    const rows = dayRows(day);
    return (
      <section
        key={day.key}
        id={`giorno-${day.key}`}
        data-day-key={day.key}
        className={cn("scroll-mt-4 rounded-lg transition-colors", drag && overKey === day.key && "bg-muted/50")}
      >
        <SectionTitle title={title} count={rows.length} />
        {rows.map((r) =>
          r.kind === "event" ? (
            <EventRow key={`e-${r.event.id}`} event={r.event} now={now} />
          ) : (
            <ActivityRow key={r.activity.id} {...rowProps(r.activity)} />
          ),
        )}
        {extraAdd ? <InlineAdd todayKey={todayKey} day={day.key} /> : null}
      </section>
    );
  };

  return (
    <div className={cn("grid gap-8", selected && wide && "xl:grid-cols-[minmax(0,1fr)_380px]")}>
      <div className="mx-auto w-full max-w-3xl min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{header.title}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground first-letter:uppercase">{header.sub}</p>

        <nav className="mt-4 inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-[3px]" aria-label="Viste">
          {TABS.map((t) => {
            const count = t.view === "today" ? page.counts.today : t.view === "inbox" ? page.counts.inbox : null;
            return (
              <Link
                key={t.view}
                href={`?view=${t.view}`}
                aria-current={view === t.view ? "page" : undefined}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
                  view === t.view && "bg-background font-medium text-foreground shadow-xs",
                )}
              >
                {t.label}
                {count ? <span className="text-xs text-muted-foreground">{count}</span> : null}
              </Link>
            );
          })}
        </nav>

        {view !== "completed" ? (
          <QuickAdd className="mt-4" todayKey={todayKey} defaultDay={view === "inbox" ? null : todayKey} />
        ) : null}

        {view === "upcoming" ? <WeekStrip days={page.days} todayKey={todayKey} /> : null}

        <div className="mt-2">
          {view === "today" && page.overdue.length > 0 ? (
            <section>
              <SectionTitle
                title="In ritardo"
                count={page.overdue.length}
                danger
                action={
                  <button
                    type="button"
                    className="text-xs font-medium text-red-600 hover:underline"
                    onClick={() =>
                      startTransition(async () => {
                        const res = await rescheduleOverdueAction();
                        if (!res.ok) toast.error(res.error);
                      })
                    }
                  >
                    Riprogramma a oggi
                  </button>
                }
              />
              {page.overdue.map((a) => (
                <ActivityRow key={a.id} {...rowProps(a, false)} showDay />
              ))}
            </section>
          ) : null}

          {view === "today" ? daySection(page.days[0], `Oggi · ${dayLabel(todayKey)}`, false) : null}
          {view === "upcoming"
            ? page.days.map((d) => daySection(d, relativeDayLabel(d.key, todayKey) === dayLabel(d.key) ? dayLabel(d.key) : `${dayLabel(d.key)} · ${relativeDayLabel(d.key, todayKey)}`, true))
            : null}

          {view === "inbox" ? (
            <section data-day-key="" className={cn("rounded-lg", drag && overKey === "" && "bg-muted/50")}>
              {page.items.map((a) => (
                <ActivityRow key={a.id} {...rowProps(a)} />
              ))}
            </section>
          ) : null}
          {view === "completed"
            ? page.items.map((a) => <ActivityRow key={a.id} {...rowProps(a, false)} showDay />)
            : null}

          {all.length === 0 && eventCount === 0 ? <EmptyState view={view} /> : null}
        </div>
      </div>

      {selected && wide ? (
        <aside className="hidden border-l pl-6 xl:block">
          <div className="sticky top-4">
            <ActivityDetail key={selected.id + selected.updatedAt.toString()} activity={selected} options={options} canPromote={canPromote} onClose={() => setSelectedId(null)} />
          </div>
        </aside>
      ) : null}
      {!wide ? (
        <ResponsiveModal open={!!selected} onOpenChange={(open) => !open && setSelectedId(null)} title="Attività" titleHidden>
          {selected ? (
            <ActivityDetail key={selected.id + selected.updatedAt.toString()} activity={selected} options={options} canPromote={canPromote} onClose={() => setSelectedId(null)} />
          ) : null}
        </ResponsiveModal>
      ) : null}

      {drag ? (
        <div
          ref={ghostRef}
          className="pointer-events-none fixed z-[60] w-56 rounded-md border bg-background p-2.5 shadow-lg"
          style={{ left: dragPosRef.current.x - 110, top: dragPosRef.current.y - 18, transform: "rotate(2deg)" }}
        >
          <span className="block truncate text-sm font-medium">{drag.title}</span>
        </div>
      ) : null}
    </div>
  );
}

function SectionTitle({
  title,
  count,
  danger,
  action,
}: {
  title: string;
  count: number;
  danger?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="mt-6 flex items-baseline gap-2 border-b pb-1.5">
      <h2 className={cn("text-sm font-semibold", danger && "text-red-600")}>{title}</h2>
      <span className="text-xs text-muted-foreground">{count}</span>
      {action ? <span className="ml-auto">{action}</span> : null}
    </div>
  );
}

function InlineAdd({ todayKey, day }: { todayKey: string; day: string }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <QuickAdd
        className="my-2"
        todayKey={todayKey}
        defaultDay={day}
        autoFocus
        placeholder={`Aggiungi a ${dayLabel(day).toLowerCase()}…`}
        onDone={() => setOpen(false)}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="flex w-full items-center gap-2.5 px-1.5 py-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <Plus className="size-4 text-red-500" />
      Aggiungi a {dayLabel(day).toLowerCase()}
    </button>
  );
}

function WeekStrip({ days, todayKey }: { days: AgendaDay[]; todayKey: string }) {
  return (
    <div className="mt-4 grid grid-cols-7 gap-1.5">
      {days.map((d) => {
        const date = new Date(`${d.key}T12:00:00Z`);
        const isToday = d.key === todayKey;
        const dots = [
          ...d.activities.slice(0, 3).map((a) => (a.priority === "urgent" ? "bg-red-500" : "bg-muted-foreground/50")),
          ...d.events.slice(0, 2).map(() => "bg-violet-500"),
        ];
        return (
          <a
            key={d.key}
            href={`#giorno-${d.key}`}
            className={cn(
              "rounded-lg border py-2 text-center transition-colors hover:bg-muted",
              isToday && "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
            )}
          >
            <div className={cn("text-[11px] uppercase tracking-wide", isToday ? "text-primary-foreground/70" : "text-muted-foreground")}>
              {formatRome(date, { weekday: "short" })}
            </div>
            <div className="text-lg font-semibold leading-tight">{formatRome(date, { day: "numeric" })}</div>
            <div className="mt-1 flex h-1.5 justify-center gap-0.5">
              {dots.map((c, i) => (
                <span key={i} className={cn("size-1.5 rounded-full", c)} />
              ))}
            </div>
          </a>
        );
      })}
    </div>
  );
}

function EmptyState({ view }: { view: ActivityPage["view"] }) {
  const text = {
    today: "Niente in programma per oggi. Scrivi sopra la prossima cosa da fare.",
    upcoming: "Settimana libera.",
    inbox: "La posta in arrivo è vuota: qui finiscono le attività senza data.",
    completed: "Nessuna attività completata.",
  }[view];
  return (
    <div className="mt-10 flex flex-col items-center gap-2 text-center text-sm text-muted-foreground">
      <Inbox className="size-6 opacity-50" />
      {text}
    </div>
  );
}
