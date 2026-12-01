import { redirect } from "next/navigation";
import { RefreshOnFocus } from "@/app/dashboard/_components/refresh-on-focus";
import { ThemeSync } from "@/components/theme-sync";
import { getCurrentUser } from "@/lib/auth";
import { addDaysToKey, dayKeyInTz, formatRome } from "@/lib/datetime";
import { resolveTheme } from "@/lib/theme/resolve";
import { getSettings } from "@/modules/settings/settings.service";
import { listPlannerTasks } from "@/modules/tasks/task.service";
import { getProfile } from "@/modules/users/user.service";
import { WeekPlanner, type PlannerNav, type PlannerTask } from "./week-planner";

/**
 * Vista mobile planner (stile Tweek): settimana verticale dei task "miei".
 * Vive FUORI dal layout dashboard (pagina a viewport pieno, niente sidebar):
 * tema utente e refresh-on-focus, forniti lì dal layout, sono montati qui.
 */
export default async function KanbanMobilePage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;
  const [{ weekStart, tasks }, settings, profile] = await Promise.all([
    listPlannerTasks(actor, sp),
    getSettings(),
    getProfile(actor, actor.id),
  ]);
  const theme = resolveTheme({
    isAuthenticated: true,
    userPreferred: profile?.preferredTheme,
    appDefault: settings.defaultTheme,
  });

  const sundayKey = addDaysToKey(weekStart, 6);
  const nav: PlannerNav = {
    prevHref: `/kanban/mobile?week=${addDaysToKey(weekStart, -7)}`,
    nextHref: `/kanban/mobile?week=${addDaysToKey(weekStart, 7)}`,
    todayHref: "/kanban/mobile",
    label: `${formatRome(new Date(`${weekStart}T00:00:00Z`), { day: "2-digit", month: "short" })} – ${formatRome(new Date(`${sundayKey}T00:00:00Z`), { day: "2-digit", month: "short" })}`,
  };

  const serialized: PlannerTask[] = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    isPrivate: t.isPrivate,
    dueDate: t.dueDate ? t.dueDate.toISOString() : null,
  }));

  return (
    <>
      <ThemeSync theme={theme} />
      <RefreshOnFocus />
      <WeekPlanner
        weekStart={weekStart}
        todayKey={dayKeyInTz(new Date())}
        tasks={serialized}
        nav={nav}
      />
    </>
  );
}
