import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isMobileUserAgent } from "@/lib/user-agent";
import { getProfile } from "@/modules/users/user.service";

/**
 * Landing di /dashboard: sui telefoni la prima pagina è la vista mobile
 * planner (/kanban/mobile, stile Tweek), altrimenti la dashboard scelta nel
 * profilo — quella operativa (task) o quella gestionale (dati, storica).
 * Il fork vive solo qui: la X del planner porta DIRETTAMENTE a
 * /dashboard/overview, quindi la vista standard resta raggiungibile da
 * mobile senza loop di redirect.
 */
export default async function DashboardRootPage() {
  const ua = (await headers()).get("user-agent");
  if (isMobileUserAgent(ua)) redirect("/kanban/mobile");

  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  // Profilo mancante (utente appena creato) = preferenza mai espressa: vale
  // il default storico, la dashboard dati.
  const profile = await getProfile(actor, actor.id);
  redirect(
    profile?.defaultDashboard === "tasks"
      ? "/dashboard/overview/task"
      : "/dashboard/overview",
  );
}
