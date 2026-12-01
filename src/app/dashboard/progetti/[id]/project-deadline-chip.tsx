import { deadlineChip, giorni } from "@/lib/deadline";
import { DeadlineChip } from "../../_components/deadline-chip";
import { projectDeadline } from "./project-metrics";

/**
 * Pastiglia della scadenza del progetto nell'header: rossa se la fine è
 * passata, ambra se è oggi o entro una settimana, neutra più avanti. Un
 * progetto concluso o senza data di fine non ne mostra nessuna.
 */
export function ProjectDeadlineChip({
  endDate,
  status,
  now,
}: {
  endDate: Date | null;
  status: string;
  now?: Date;
}) {
  const chip = deadlineChip(projectDeadline(endDate, status, now), {
    overdue: (days) => `scaduto da ${giorni(days)}`,
    today: "scade oggi",
    upcoming: (days) => `tra ${giorni(days)}`,
  });
  return chip ? <DeadlineChip {...chip} /> : null;
}
