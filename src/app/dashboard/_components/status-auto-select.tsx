"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toastIfStaleDeployment } from "@/lib/stale-deployment";

/**
 * Select di stato che salva subito al cambio valore, senza bottone "Aggiorna"
 * separato. Aggiornamento ottimistico con rollback in caso di errore.
 *
 * `router.refresh()` dopo l'azione (dentro la stessa transition, in sequenza
 * dopo l'await): senza, su pagine con segmento dinamico (es. /preventivi/[id])
 * la Router Cache lato client (staleTimes.dynamic in next.config.ts) può
 * mostrare dati vecchi finché non parte una navigazione successiva qualsiasi.
 * Chiamarlo in sequenza (non in parallelo) dopo l'action evita la race di due
 * refresh concorrenti che in passato lasciava alcuni pezzi di pagina non aggiornati.
 */
export function StatusAutoSelect({
  id,
  status,
  options,
  action,
  successMessage,
  triggerClassName,
  ariaLabel = "Stato",
}: {
  id: string;
  status: string;
  options: { value: string; label: string }[];
  action: (formData: FormData) => Promise<void>;
  successMessage: string;
  triggerClassName?: string;
  ariaLabel?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(status);
  const [pending, startTransition] = useTransition();

  useEffect(() => setValue(status), [status]);

  function handleChange(next: string) {
    if (next === value || pending) return;
    setValue(next);
    const fd = new FormData();
    fd.set("id", id);
    fd.set("status", next);
    startTransition(async () => {
      try {
        await action(fd);
        router.refresh();
        toast.success(successMessage);
      } catch (err) {
        setValue(status);
        if (!toastIfStaleDeployment(err)) toast.error("Impossibile aggiornare lo stato");
      }
    });
  }

  return (
    <Select value={value} onValueChange={handleChange} disabled={pending}>
      <SelectTrigger className={triggerClassName} aria-label={ariaLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
