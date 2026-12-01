"use client";

import { useLongTask } from "@/hooks/use-long-task";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createQuoteVersionAction,
  regenerateVersionPdfAction,
} from "../actions";

/**
 * Le due sole parti interattive delle versioni del documento. Stanno insieme
 * in un file "use client" perché la scheda che le ospita resta un componente
 * server: nel browser finisce un pulsante, non l'elenco.
 *
 * Nessuna delle due usa `ToastForm`: quelle azioni non restituiscono `void` ma
 * l'esito, e il messaggio d'errore va mostrato TALE E QUALE — per una bozza
 * incompleta è l'elenco di ciò che manca, e un generico "operazione non
 * riuscita" costringerebbe a indovinare.
 */

/**
 * "Genera versione": congela il documento e ne stampa il PDF.
 *
 * `beforeGenerate` serve a chi ha modifiche non ancora sul database (l'editor,
 * che salva in automatico): la versione fotografa il DATABASE, non lo stato
 * locale, quindi prima si salva e solo se il salvataggio riesce si genera.
 */
export function GenerateVersionButton({
  quoteId,
  disabled = false,
  variant = "outline",
  size = "default",
  beforeGenerate,
}: {
  quoteId: string;
  disabled?: boolean;
  variant?: "default" | "outline";
  /** `sm` con icona: la taglia delle azioni rapide della scheda preventivo. */
  size?: "default" | "sm";
  beforeGenerate?: () => Promise<{ ok: boolean; error?: string }>;
}) {
  const router = useRouter();
  const [pending, run] = useLongTask();

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={size === "sm" ? "shrink-0" : undefined}
      disabled={disabled || pending}
      onClick={() =>
        run(async () => {
          try {
            if (beforeGenerate) {
              const saved = await beforeGenerate();
              if (!saved.ok) {
                toast.error(
                  saved.error || "Salva le modifiche prima di generare la versione",
                );
                return;
              }
            }
            const result = await createQuoteVersionAction(quoteId);
            if (result.error) {
              toast.error(result.error);
              return;
            }
            toast.success(`Versione v${result.versionNumber} creata`);
            router.refresh();
          } catch {
            toast.error("Generazione della versione non riuscita");
          }
        })
      }
    >
      {size === "sm" ? <Layers className="size-4" /> : null}
      {pending ? "Generazione…" : "Genera versione"}
    </Button>
  );
}

/** Ripara una versione rimasta senza PDF: stesso snapshot, stesso documento. */
export function RegeneratePdfButton({
  quoteId,
  versionId,
}: {
  quoteId: string;
  versionId: string;
}) {
  const router = useRouter();
  const [pending, run] = useLongTask();

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        run(async () => {
          try {
            const result = await regenerateVersionPdfAction(quoteId, versionId);
            if (result.error) {
              toast.error(result.error);
              return;
            }
            toast.success("PDF rigenerato");
            router.refresh();
          } catch {
            toast.error("Rigenerazione del PDF non riuscita");
          }
        })
      }
    >
      {pending ? "Rigenerazione…" : "Rigenera PDF"}
    </Button>
  );
}
