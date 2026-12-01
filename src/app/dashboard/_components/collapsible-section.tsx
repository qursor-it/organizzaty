import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/**
 * Sezione collassabile riutilizzabile. È un Server Component che compone le
 * primitive Radix (client): lo stato open/closed è gestito internamente, senza
 * handler, quindi è usabile direttamente nelle pagine server.
 */
export function CollapsibleSection({
  title,
  subtitle,
  defaultOpen = false,
  actions,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  defaultOpen?: boolean;
  /** Bottoni extra nell'header, fuori dal CollapsibleTrigger (niente <button> annidati). */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    // shrink-0: la card ha overflow-hidden, quindi per spec CSS il suo
    // min-height:auto risolve a 0 — dentro un flex-col scrollabile (pagina
    // task) il flexbox la comprimerebbe fino quasi a sparire pur di stare
    // nello spazio disponibile, invece di far scorrere il contenitore.
    <Card className="shrink-0 overflow-hidden py-0">
      <Collapsible defaultOpen={defaultOpen}>
        <div className="flex items-center gap-2 p-4 hover:bg-muted/40">
          <CollapsibleTrigger className="flex flex-1 items-center gap-2 text-left">
            <div>
              <div className="font-semibold">{title}</div>
              {subtitle ? (
                <div className="text-sm text-muted-foreground">{subtitle}</div>
              ) : null}
            </div>
          </CollapsibleTrigger>
          {actions ? (
            <div className="flex shrink-0 items-center gap-1">{actions}</div>
          ) : null}
          <CollapsibleTrigger
            className="group shrink-0 rounded p-1 text-muted-foreground hover:bg-muted"
            aria-label="Espandi/comprimi sezione"
          >
            <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <CardContent className="border-t p-4">{children}</CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
