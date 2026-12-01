import { Activity } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import {
  getDocumentTimeline,
  type TimelineDocumentRef,
} from "@/modules/timeline/timeline.service";
import { SectionCard } from "./section-card";
import { TimelineView } from "./timeline-view";

/**
 * Card «Attività» delle schede documento: la storia del documento (creazione,
 * versioni, cambi di stato, incassi) presa dalla timeline, la stessa che il
 * cliente vede aggregata. Fa la propria query, così sta dentro un `<Suspense>`.
 */
export async function DocumentActivityCard({
  actor,
  selfEntityId,
  refs,
}: {
  actor: CurrentUser;
  /** Il documento della pagina: i suoi eventi non linkano a sé stessi. */
  selfEntityId: string;
  refs: TimelineDocumentRef[];
}) {
  const events = await getDocumentTimeline(actor, refs);
  return (
    <SectionCard id="attivita" title="Attività" icon={Activity}>
      <TimelineView
        events={events}
        selfEntityId={selfEntityId}
        emptyHint="Creazione, cambi di stato, versioni e incassi compariranno qui."
      />
    </SectionCard>
  );
}
