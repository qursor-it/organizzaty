import { Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { initials, userAvatarStyle } from "@/lib/user-color";
import type { TaskOverviewData } from "@/modules/dashboard/dashboard.service";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

/**
 * Carico degli altri: una riga per persona con quanti task aperti ha e quanti
 * sono già scaduti. Risponde a "cosa dovrebbero fare gli altri" in una
 * schermata sola, senza dover aprire una board per volta.
 */
export function OthersWorkloadCard({
  others,
}: {
  others: TaskOverviewData["others"];
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="size-4" aria-hidden />
          Sul tavolo degli altri
        </CardTitle>
        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
          {others.reduce((s, o) => s + o.open, 0)}
        </span>
      </CardHeader>
      <CardContent>
        {others.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">
            Nessun task aperto assegnato ad altri.
          </p>
        ) : (
          <ul className="divide-y">
            {others.map((o) => (
              <li key={o.userId} className="flex items-center gap-2 py-2">
                <span
                  className="flex size-6 shrink-0 items-center justify-center rounded-full text-micro font-semibold"
                  style={userAvatarStyle(o.userId)}
                >
                  {initials(o.name)}
                </span>
                {/* Nome e basta: l'elenco task non filtra per assegnatario,
                    e un link che porta a una lista non filtrata prometterebbe
                    qualcosa che non c'è. */}
                <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
                {o.overdue > 0 ? (
                  <span className={cn("shrink-0 rounded px-1.5 text-xs font-medium tabular-nums", SOFT_TONE_CLASS.danger)}>
                    {o.overdue} in ritardo
                  </span>
                ) : null}
                <span className="w-10 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
                  {o.open}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
