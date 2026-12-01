import { redirect } from "next/navigation";
import {
  AlarmClock,
  CalendarDays,
  CalendarRange,
  CircleDashed,
  Hourglass,
  Inbox,
  ListTodo,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { STALE_AFTER_DAYS } from "@/modules/dashboard/dashboard.service";
import { MetricCard } from "../../_components/metric-card";
import { OthersWorkloadCard } from "./others-workload-card";
import { TaskGroupCard } from "./task-group-card";
import { taskOverviewFor } from "../task-overview";

/**
 * Dashboard operativa: cosa devo fare, in che ordine, e cosa sta in mano agli
 * altri. Gemella della dashboard dati (../page.tsx); la tab in cima alterna le
 * due e il profilo decide quale si apre da /dashboard.
 */
export default async function TaskOverviewPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const o = await taskOverviewFor(actor);
  const inSettimana = o.today.length + o.week.length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard
          icon={AlarmClock}
          label="In ritardo"
          value={o.overdue.length}
          hint={o.overdue.length === 0 ? "Niente scaduto" : "Scadenza già passata"}
        />
        <MetricCard
          icon={CalendarDays}
          label="Entro 7 giorni"
          value={inSettimana}
          hint={`di cui ${o.today.length} oggi`}
        />
        <MetricCard
          icon={ListTodo}
          label="Aperti su di te"
          value={o.mineTotal}
          hint="Assegnati a te o tuoi privati"
        />
        <MetricCard
          icon={Hourglass}
          label="Fermi"
          value={o.stale.length}
          hint={`Stessa colonna da ${STALE_AFTER_DAYS}+ giorni`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* ── Il proprio lavoro, in ordine di urgenza ── */}
        <div className="flex flex-col gap-4 xl:col-span-2">
          <TaskGroupCard
            title="In ritardo"
            icon={AlarmClock}
            tone="danger"
            tasks={o.overdue}
            empty="Nessun task scaduto. "
          />
          <TaskGroupCard
            title="Oggi"
            icon={CalendarDays}
            tone="warning"
            tasks={o.today}
            empty="Niente in scadenza oggi."
          />
          <TaskGroupCard
            title="Prossimi 7 giorni"
            icon={CalendarRange}
            tasks={o.week}
            empty="Nessuna scadenza nella settimana."
          />
          <TaskGroupCard
            title={`Fermi da ${STALE_AFTER_DAYS}+ giorni`}
            icon={Hourglass}
            tasks={o.stale}
            metaMode="stale"
            empty="Nessun task fermo: tutto si è mosso di recente."
          />
        </div>

        {/* ── Il resto: gli altri, il non assegnato, il senza data ── */}
        <div className="flex flex-col gap-4">
          <OthersWorkloadCard others={o.others} />
          <TaskGroupCard
            title="Senza assegnatario"
            icon={Inbox}
            tasks={o.unassigned.items}
            empty="Ogni task aperto ha un responsabile."
            compact
          />
          <TaskGroupCard
            title="Senza scadenza"
            icon={CircleDashed}
            tasks={o.undated}
            empty="Tutti i tuoi task hanno una data."
            compact
          />
        </div>
      </div>
    </div>
  );
}
