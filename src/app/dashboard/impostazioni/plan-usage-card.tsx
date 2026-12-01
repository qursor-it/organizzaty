import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRome } from "@/lib/datetime";
import { formatBytesReadable } from "@/lib/format-size";
import { cn } from "@/lib/utils";
import type { PlanUsage } from "@/modules/subscriptions/subscription.usage";

const STATE_LABEL: Record<PlanUsage["state"], string> = {
  trial: "In prova",
  active: "Attivo",
  locked: "Bloccato",
  suspended: "Sospeso",
  deleting: "In cancellazione",
};

function Meter({ label, used, limit, text }: { label: string; used: number; limit: number | null; text: string }) {
  const pct = limit && limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">{text}</span>
      </div>
      {limit !== null ? (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 overflow-hidden rounded-full bg-foreground/10"
        >
          <div
            className={cn("h-full rounded-full", pct >= 95 ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-foreground/50")}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

function trialText(usage: PlanUsage): string | null {
  if (usage.state !== "trial" || !usage.trialEndsAt) return null;
  const when = formatRome(usage.trialEndsAt, { day: "numeric", month: "long", year: "numeric" });
  const days = usage.daysLeft ?? 0;
  const left = days === 1 ? "Manca 1 giorno" : days === 0 ? "Ultimo giorno" : `Mancano ${days} giorni`;
  return `${left} (la prova finisce il ${when})`;
}

/**
 * Scheda «Piano e consumi»: fascia, stato e quanto l'azienda sta usando di spazio e utenti.
 * Solo presentazione: i numeri arrivano da `getPlanUsage`, che la pagina chiama per owner e admin.
 */
export function PlanUsageCard({ usage }: { usage: PlanUsage }) {
  const trial = trialText(usage);
  const { storage, users } = usage;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Piano e consumi</CardTitle>
          {usage.provisional ? <Badge variant="outline">Valori di prova</Badge> : null}
        </div>
        <CardDescription>
          Fascia <strong className="font-medium text-foreground">{usage.planName}</strong>,{" "}
          {STATE_LABEL[usage.state].toLowerCase()}.{trial ? ` ${trial}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Meter
          label="Spazio"
          used={storage.usedBytes}
          limit={storage.limitBytes}
          text={
            storage.limitBytes === null
              ? `${formatBytesReadable(storage.usedBytes)} usati, nessun limite`
              : `${formatBytesReadable(storage.usedBytes)} di ${formatBytesReadable(storage.limitBytes)}`
          }
        />
        <Meter
          label="Utenti attivi"
          used={users.used}
          limit={users.limit}
          text={users.limit === null ? `${users.used}, nessun limite` : `${users.used} di ${users.limit} utenti`}
        />
      </CardContent>
    </Card>
  );
}
