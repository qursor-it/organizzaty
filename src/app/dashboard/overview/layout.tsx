import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { DashboardTabs } from "./dashboard-tabs";
import { buildGreeting } from "./greeting";
import { taskOverviewFor } from "./task-overview";

/**
 * Testata comune alle due dashboard (dati e task): data, saluto contestuale
 * e l'interruttore fra le due. Sta in un layout e non nelle pagine così
 * passando da una all'altra la testata resta ferma: si aggiorna solo il
 * contenuto sotto.
 */
export default async function OverviewLayout({ children }: { children: ReactNode }) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const tasks = await taskOverviewFor(actor);
  const g = buildGreeting({
    now: new Date(),
    name: actor.name,
    overdue: tasks.overdue.length,
    today: tasks.today.length,
  });

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-muted-foreground first-letter:uppercase">{g.date}</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{g.title}</h1>
          <p className="text-muted-foreground">{g.message}</p>
        </div>
        <DashboardTabs />
      </section>
      {children}
    </div>
  );
}
