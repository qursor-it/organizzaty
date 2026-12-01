"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RichField } from "@/components/editor/rich-field";
import { statusOptions } from "@/lib/status-badge";
import { createClientAction, type ClientFormState } from "./actions";

const FORM_ID = "client-create-form";

export function ClientCreateDialog() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createClientAction,
    {} as ClientFormState,
  );

  // createClientAction chiama redirect() al successo → il modal si chiude via navigazione
  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo cliente
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo cliente"
        className="sm:max-w-2xl"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea cliente"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="cc-name">Nome *</Label>
              <Input id="cc-name" name="name" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-type">Tipo</Label>
              <Select name="type" defaultValue="company">
                <SelectTrigger id="cc-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions("clientType").map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-email">Email</Label>
              <Input id="cc-email" name="primaryEmail" type="email" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-phone">Telefono</Label>
              <Input id="cc-phone" name="phone" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-vat">Partita IVA</Label>
              <Input id="cc-vat" name="vatNumber" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-tax">Codice fiscale</Label>
              <Input id="cc-tax" name="taxCode" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-city">Città</Label>
              <Input id="cc-city" name="city" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-country">Paese</Label>
              <Input id="cc-country" name="country" defaultValue="IT" />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Note</Label>
            <RichField mode="create" name="notes" minHeightPx={120} />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
