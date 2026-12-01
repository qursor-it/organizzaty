"use client";

import { useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";
import { toastIfStaleDeployment } from "@/lib/stale-deployment";
import { cn } from "@/lib/utils";

/**
 * Form per server action che restituiscono `void` (archivia, elimina, toggle,
 * aggiungi/rimuovi…): invoca l'azione e mostra un toast di esito. Da NON usare
 * con azioni che fanno `redirect()` — in quel caso la navigazione è già il
 * feedback e va lasciato il `<form action={…}>` nativo.
 *
 * Un'azione che lancia mostra `error`, fisso: in produzione il messaggio di un
 * errore lanciato non arriva al client. Un'azione che restituisce un
 * `ActionResult` fallito mostra invece il suo messaggio (es. "File troppo
 * grande").
 */
export function ToastForm({
  action,
  success,
  error = "Operazione non riuscita",
  className,
  resetOnSuccess = false,
  children,
}: {
  action: (formData: FormData) => Promise<void | ActionResult> | void;
  success: string;
  error?: string;
  className?: string;
  resetOnSuccess?: boolean;
  children: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <form
      className={cn(className, pending && "pointer-events-none opacity-60")}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const formData = new FormData(form);
        startTransition(async () => {
          try {
            const result = await action(formData);
            if (result && !result.ok) {
              toast.error(result.error);
              return;
            }
            toast.success(success);
            if (resetOnSuccess) form.reset();
          } catch (err) {
            if (!toastIfStaleDeployment(err)) toast.error(error);
          }
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
    </form>
  );
}
