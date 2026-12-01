"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/app/dashboard/_components/confirm-dialog";
import { toastIfStaleDeployment } from "@/lib/stale-deployment";

export function ConfirmDeleteButton({
  id,
  action,
  label = "Elimina",
  confirmLabel = label,
  pendingLabel = "Eliminazione...",
  errorMessage = "Eliminazione non riuscita",
  title,
  description,
  success,
  redirectTo,
  size = "sm",
  iconOnly = false,
  trigger,
  onSuccess,
}: {
  id: string;
  action: (formData: FormData) => Promise<void> | void;
  label?: string;
  /** Testo del pulsante di conferma nel dialog: di default ripete `label`
   *  ("Archivia" non deve aprire un dialog che chiede "Elimina"). */
  confirmLabel?: string;
  pendingLabel?: string;
  errorMessage?: string;
  title: string;
  description: string;
  success: string;
  redirectTo?: string;
  size?: "sm" | "default";
  /** Solo icona cestino, discreta (per righe di tabella/lista): rosso solo su hover. */
  iconOnly?: boolean;
  /** Trigger custom (es. una "×" su un chip tag): sostituisce il bottone di default. */
  trigger?: React.ReactNode;
  /** Richiamata dopo l'eliminazione riuscita (es. per chiudere un dialog che la contiene). */
  onSuccess?: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      pendingLabel={pendingLabel}
      pending={pending}
      trigger={
        trigger ??
        (iconOnly ? (
          <Button
            type="button"
            writes
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-destructive"
            aria-label={label}
            title={label}
          >
            <Trash2 />
          </Button>
        ) : (
          <Button type="button" writes variant="ghost" size={size} className="text-destructive">
            <Trash2 />
            {label}
          </Button>
        ))
      }
      onConfirm={() => {
        const formData = new FormData();
        formData.set("id", id);
        if (redirectTo) formData.set("redirectTo", redirectTo);
        startTransition(async () => {
          try {
            await action(formData);
            toast.success(success);
            onSuccess?.();
            if (redirectTo) {
              router.push(redirectTo);
            } else {
              router.refresh();
            }
          } catch (err) {
            if (!toastIfStaleDeployment(err)) toast.error(errorMessage);
          }
        });
      }}
    />
  );
}
