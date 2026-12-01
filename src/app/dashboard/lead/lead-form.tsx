"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RichField } from "@/components/editor/rich-field";
import { useActionToast } from "../_components/use-action-toast";
import type { LeadData } from "@/modules/leads/lead.types";
import {
  createLeadAction,
  updateLeadAction,
  type LeadFormState,
} from "./actions";

const initialState: LeadFormState = {};

function Field({
  name,
  label,
  defaultValue,
  required,
  type = "text",
}: {
  name: string;
  label: string;
  defaultValue?: string | number | null;
  required?: boolean;
  type?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type={type} defaultValue={defaultValue ?? ""} required={required} />
    </div>
  );
}

export function LeadForm({
  mode,
  lead,
}: {
  mode: "create" | "edit";
  lead?: LeadData;
}) {
  const action = mode === "create" ? createLeadAction : updateLeadAction;
  const [state, formAction, pending] = useFormAction(action, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  return (
    <form action={formAction} className="space-y-6">
      {mode === "edit" && lead ? (
        <>
          <input type="hidden" name="id" value={lead.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={lead.updatedAt.toISOString()}
          />
        </>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="name" label="Nome referente" defaultValue={lead?.name} required />
        <Field name="companyName" label="Azienda" defaultValue={lead?.companyName} required />
        <Field name="email" label="Email" defaultValue={lead?.email} />
        <Field name="phone" label="Telefono" defaultValue={lead?.phone} />
        <Field name="source" label="Origine" defaultValue={lead?.source} />
        <Field
          name="estimatedValue"
          label="Valore stimato €"
          type="number"
          defaultValue={lead?.estimatedValue}
        />
      </div>

      <div className="space-y-2">
        <Label>Note</Label>
        {mode === "edit" && lead ? (
          // Documento collaborativo live (Yjs + Hocuspocus, vedi updateLeadAction):
          // il contenuto NON viaggia più con il form, lo persiste il sidecar.
          <RichField
            key={lead.id}
            mode="edit"
            entity="lead"
            id={lead.id}
            field="notes"
            fallbackValue={lead.notes ?? ""}
            minHeightPx={150}
            imageUpload={{ entityType: "lead", entityId: lead.id }}
          />
        ) : (
          <RichField
            mode="create"
            name="notes"
            defaultValue={lead?.notes ?? ""}
            minHeightPx={150}
          />
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : mode === "create" ? "Crea lead" : "Salva"}
        </Button>
        {state.error ? (
          <span className="text-sm text-destructive" role="alert">
            {state.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}
