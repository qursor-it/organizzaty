import { Badge } from "@/components/ui/badge";
import { TONE_CLASS, type Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { AccessState } from "@/modules/subscriptions/subscription.state";
import { STATE_LABELS } from "./labels";

/** Gli stati passano dai toni condivisi: il rosso pieno resta alle azioni distruttive. */
const TONES: Record<AccessState, Tone> = {
  trial: "info",
  active: "success",
  locked: "warning",
  suspended: "danger",
  deleting: "neutral",
};

export function StateBadge({ state }: { state: AccessState }) {
  return <Badge className={cn("border-transparent", TONE_CLASS[TONES[state]])}>{STATE_LABELS[state]}</Badge>;
}
