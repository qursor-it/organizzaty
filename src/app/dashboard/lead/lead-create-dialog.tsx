"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { RichField } from "@/components/editor/rich-field";
import { createLeadAction, type LeadFormState } from "./actions";
import { LeadContactsEditor } from "./lead-contacts-editor";

const FORM_ID = "lead-create-form";

export function LeadCreateDialog() {
  const [open, setOpen] = useState(false);
  // createLeadAction chiama redirect() al successo → il modal si chiude via navigazione
  const [state, action, pending] = useFormAction(
    createLeadAction,
    {} as LeadFormState,
  );

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo lead
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo lead"
        className="sm:max-w-xl"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea lead"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="lc-company">Azienda *</Label>
              <Input id="lc-company" name="companyName" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lc-email">Email</Label>
              <Input id="lc-email" name="email" type="email" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lc-phone">Telefono</Label>
              <Input id="lc-phone" name="phone" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lc-source">Origine</Label>
              <Input id="lc-source" name="source" placeholder="es. referral, sito" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lc-value">Valore stimato €</Label>
              <Input id="lc-value" name="estimatedValue" type="number" min="0" step="1" />
            </div>
          </div>
          <LeadContactsEditor />
          <div className="space-y-2">
            <Label>Note</Label>
            <RichField mode="create" name="notes" minHeightPx={120} />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
