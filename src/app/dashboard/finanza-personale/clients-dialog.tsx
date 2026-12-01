"use client";

import { useEffect, useState } from "react";
import { Pencil, Users } from "lucide-react";
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  createPersonalClientAction,
  deletePersonalClientAction,
  updatePersonalClientAction,
  type PfState,
} from "./actions";

// Un solo form è montato per volta (crea O modifica), quindi condividono l'id.
const FORM_ID = "personal-client-form";

export interface PersonalClientView {
  id: string;
  name: string;
  vatOrTaxCode: string | null;
  email: string | null;
}

/** Gestione anagrafica clienti personali: lista + crea + modifica + elimina. */
export function ClientsDialog({ clients }: { clients: PersonalClientView[] }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PersonalClientView | null>(null);
  const [createState, createFormAction, createPending] = useFormAction(
    createPersonalClientAction,
    {} as PfState,
  );
  const [updateState, updateFormAction, updatePending] = useFormAction(
    updatePersonalClientAction,
    {} as PfState,
  );
  useActionToast(createState);
  useActionToast(updateState);

  useEffect(() => {
    if (updateState.success) setEditing(null);
  }, [updateState.success]);

  return (
    <>
      <Button
        variant="outline"
        aria-label="Clienti personali"
        onClick={() => setOpen(true)}
      >
        <Users className="h-4 w-4 sm:mr-2" />
        <span className="hidden sm:inline">Clienti</span>
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="I tuoi clienti personali"
        footer={
          editing ? (
            <ModalFormFooter
              formId={FORM_ID}
              submitLabel="Salva"
              pendingLabel="Salvataggio…"
              pending={updatePending}
              onCancel={() => setEditing(null)}
              error={updateState.error}
            />
          ) : (
            <ModalFormFooter
              formId={FORM_ID}
              submitLabel="Aggiungi"
              pendingLabel="Aggiunta…"
              pending={createPending}
              error={createState.error}
            />
          )
        }
      >
        {clients.length > 0 ? (
          <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
            {clients.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-2 rounded-md border px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{c.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[c.vatOrTaxCode, c.email].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Modifica cliente"
                  onClick={() => setEditing(c)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Pencil />
                </Button>
                <ConfirmDeleteButton
                  id={c.id}
                  action={deletePersonalClientAction}
                  title={`Eliminare «${c.name}»?`}
                  description="Il cliente sparisce dai select; le fatture già emesse continuano a mostrarne il nome."
                  success="Cliente eliminato"
                  iconOnly
                  label="Elimina"
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nessun cliente personale: creane uno qui sotto o direttamente dalla
            nuova fattura.
          </p>
        )}

        {editing ? (
          <form
            key={editing.id}
            id={FORM_ID}
            action={updateFormAction}
            className="space-y-3 rounded-md border bg-muted/30 p-3"
          >
            <input type="hidden" name="id" value={editing.id} />
            <p className="text-sm font-medium">Modifica «{editing.name}»</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-client-name">Nome</Label>
                <Input
                  id="edit-client-name"
                  name="name"
                  defaultValue={editing.name}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-client-vat">P.IVA / CF</Label>
                <Input
                  id="edit-client-vat"
                  name="vatOrTaxCode"
                  defaultValue={editing.vatOrTaxCode ?? ""}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-client-email">Email</Label>
                <Input
                  id="edit-client-email"
                  name="email"
                  defaultValue={editing.email ?? ""}
                />
              </div>
            </div>
          </form>
        ) : (
          <form
            id={FORM_ID}
            action={createFormAction}
            className="space-y-3 rounded-md border p-3"
          >
            <p className="text-sm font-medium">Nuovo cliente</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-client-name">Nome</Label>
                <Input id="new-client-name" name="name" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-client-vat">P.IVA / CF</Label>
                <Input id="new-client-vat" name="vatOrTaxCode" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="new-client-email">Email</Label>
                <Input id="new-client-email" name="email" />
              </div>
            </div>
          </form>
        )}
      </ResponsiveModal>
    </>
  );
}
