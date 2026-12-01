import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getActivity, getActivityPage } from "@/modules/activities/activity.service";
import { listClientOptions } from "@/modules/clients/client.service";
import { listLeadOptions } from "@/modules/leads/lead.service";
import { listProjectOptions } from "@/modules/projects/project.service";
import { canManageTasks } from "@/modules/tasks/task.permissions";
import { ActivitiesView } from "./activities-view";

const VIEWS = ["today", "upcoming", "inbox", "completed"] as const;

export default async function AttivitaPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; a?: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  const sp = await searchParams;
  const view = VIEWS.find((v) => v === sp.view) ?? "today";

  // Le tendine dei collegamenti mostrano solo i moduli che l'utente può leggere.
  const [page, linked, clients, leads, projects] = await Promise.all([
    getActivityPage(actor, view),
    // Deep-link dal Calendario: ?a=<id> apre subito il dettaglio, anche fuori dalla vista.
    sp.a ? getActivity(actor, sp.a).catch(() => null) : Promise.resolve(null),
    listClientOptions(actor).catch(() => []),
    listLeadOptions(actor).catch(() => []),
    listProjectOptions(actor).catch(() => []),
  ]);

  return (
    <ActivitiesView
      page={page}
      linked={linked}
      options={{ clients, leads, projects }}
      canPromote={canManageTasks(actor)}
    />
  );
}
