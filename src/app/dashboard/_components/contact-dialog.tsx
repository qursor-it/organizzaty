"use client";

import { useId, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";

/**
 * Aggiunta di un referente (cliente o lead) dal "+" nell'header della card
 * Contatti. `addAction` è la server action del proprietario: riceve il form
 * con `ownerField` = `ownerId` e fa già `revalidatePath` sulla scheda.
 */
export function ContactDialog({
  ownerField,
  ownerId,
  addAction,
  description,
}: {
  ownerField: "clientId" | "leadId";
  ownerId: string;
  addAction: (formData: FormData) => Promise<void>;
  description: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const formId = useId();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    setError(null);
    startTransition(async () => {
      try {
        await addAction(formData);
        toast.success("Contatto aggiunto");
        form.reset();
        setOpen(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Operazione non riuscita");
      }
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Nuovo contatto"
        onClick={() => setOpen(true)}
      >
        <Plus className="size-4" />
      </Button>

      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo contatto"
        description={description}
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Aggiungi contatto"
            pending={pending}
            error={error}
            onCancel={() => setOpen(false)}
          />
        }
      >
        <form id={formId} onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input type="hidden" name={ownerField} value={ownerId} />
          <div className="space-y-2">
            <Label htmlFor={`${formId}-firstName`}>Nome</Label>
            <Input id={`${formId}-firstName`} name="firstName" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-lastName`}>Cognome</Label>
            <Input id={`${formId}-lastName`} name="lastName" />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${formId}-role`}>Ruolo</Label>
            <Input id={`${formId}-role`} name="role" placeholder="es. Responsabile acquisti" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-email`}>Email</Label>
            <Input id={`${formId}-email`} name="email" type="email" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-phone`}>Telefono</Label>
            <Input id={`${formId}-phone`} name="phone" />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <input
              id={`${formId}-isPrimary`}
              name="isPrimary"
              type="checkbox"
              className="size-4"
            />
            <Label htmlFor={`${formId}-isPrimary`}>Contatto primario</Label>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
