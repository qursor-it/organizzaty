import { Check, Route } from "lucide-react";
import type { QuoteStatus } from "@/generated/prisma/client";
import { formatRome } from "@/lib/datetime";
import { TONE_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { SectionCard } from "../../_components/section-card";
import type { QuoteStep } from "./quote-metrics";

/** Dove si trova il preventivo, detto in una frase sotto il percorso. */
const STATUS_SENTENCE: Record<QuoteStatus, string> = {
  draft: "In preparazione: quando il documento è pronto, genera una versione e invialo al cliente.",
  sent: "In attesa della risposta del cliente.",
  accepted: "Accettato dal cliente: il prossimo passo è la fattura.",
  invoiced: "Fatturato: la fattura collegata è qui sotto.",
  rejected: "Rifiutato dal cliente.",
  expired: "Scaduto senza una risposta del cliente.",
  cancelled: "Annullato.",
};

/**
 * Card «Percorso»: gli stati del preventivo come passi, con il punto in cui si
 * trova adesso. Il comando per avanzare sta nelle azioni rapide; qui si legge
 * solo a che punto si è.
 */
export function QuotePathCard({ status, steps }: { status: QuoteStatus; steps: QuoteStep[] }) {
  return (
    <SectionCard id="percorso" title="Percorso" icon={Route}>
      <div className="space-y-4">
        <ol className="flex items-start" aria-label="Percorso del preventivo">
          {steps.map((step, i) => {
            const prev = steps[i - 1];
            const next = steps[i + 1];
            return (
              <li
                key={step.label}
                className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center"
                aria-current={step.state === "current" ? "step" : undefined}
              >
                <div className="flex w-full items-center">
                  <Connector visible={Boolean(prev)} reached={step.state !== "todo"} />
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums",
                      step.state === "done" && "border-foreground/40 bg-muted text-foreground",
                      step.state === "current" &&
                        (step.tone
                          ? cn("border-transparent", TONE_CLASS[step.tone])
                          : "border-primary bg-primary text-primary-foreground"),
                      step.state === "todo" && "border-dashed text-muted-foreground",
                    )}
                  >
                    {step.state === "done" ? <Check className="size-3.5" aria-hidden /> : i + 1}
                  </span>
                  <Connector visible={Boolean(next)} reached={Boolean(next && next.state !== "todo")} />
                </div>
                <span
                  className={cn(
                    "text-xs",
                    step.state === "current" ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {step.label}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {step.date ? formatRome(step.date, { day: "numeric", month: "short" }) : " "}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="text-sm text-muted-foreground">{STATUS_SENTENCE[status]}</p>
      </div>
    </SectionCard>
  );
}

function Connector({ visible, reached }: { visible: boolean; reached: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("h-px flex-1", !visible ? "bg-transparent" : reached ? "bg-foreground/40" : "bg-border")}
    />
  );
}
