import { Activity } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { getClientTimeline } from "@/modules/timeline/timeline.service";
import { SectionCard } from "../../_components/section-card";
import { TimelineView } from "../../_components/timeline-view";

/**
 * Card «Attività recente»: la timeline aggregata del cliente. Fa la propria
 * query dentro il suo <Suspense> per non bloccare header e KPI.
 */
export async function ClientTimelineCard({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  const timeline = await getClientTimeline(actor, clientId);
  return (
    <SectionCard id="timeline" title="Attività recente" icon={Activity}>
      <TimelineView events={timeline} />
    </SectionCard>
  );
}
