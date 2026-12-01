"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RichField } from "@/components/editor/rich-field";
import { statusOptions } from "@/lib/status-badge";
import type { ClientRecord } from "@/modules/clients/client.types";
import { useActionToast } from "../_components/use-action-toast";
import {
  createClientAction,
  updateClientAction,
  type ClientFormState,
} from "./actions";

const initialState: ClientFormState = {};

function Field({
  name,
  label,
  defaultValue,
  required,
}: {
  name: string;
  label: string;
  defaultValue?: string | null;
  required?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} defaultValue={defaultValue ?? ""} required={required} />
    </div>
  );
}

export function ClientForm({
  mode,
  client,
}: {
  mode: "create" | "edit";
  client?: ClientRecord;
}) {
  const action = mode === "create" ? createClientAction : updateClientAction;
  const [state, formAction, pending] = useFormAction(action, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  return (
    <form action={formAction} className="space-y-6">
      {mode === "edit" && client ? (
        <>
          <input type="hidden" name="id" value={client.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={client.updatedAt.toISOString()}
          />
        </>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="name" label="Nome" defaultValue={client?.name} required />
        <div className="space-y-2">
          <Label htmlFor="cf-type">Tipo</Label>
          <Select name="type" defaultValue={client?.type ?? "company"}>
            <SelectTrigger id="cf-type" className="w-full">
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
        <Field name="primaryEmail" label="Email" defaultValue={client?.primaryEmail} />
        <Field name="phone" label="Telefono" defaultValue={client?.phone} />
        <Field name="website" label="Sito" defaultValue={client?.website} />
        <Field name="vatNumber" label="Partita IVA" defaultValue={client?.vatNumber} />
        <Field name="taxCode" label="Codice fiscale" defaultValue={client?.taxCode} />
        <Field name="addressLine1" label="Indirizzo" defaultValue={client?.addressLine1} />
        <Field name="addressLine2" label="Indirizzo (2)" defaultValue={client?.addressLine2} />
        <Field name="city" label="Città" defaultValue={client?.city} />
        <Field name="postalCode" label="CAP" defaultValue={client?.postalCode} />
        <Field name="province" label="Provincia" defaultValue={client?.province} />
        <Field name="country" label="Paese" defaultValue={client?.country ?? "IT"} />
      </div>

      <div className="space-y-2">
        <Label>Note</Label>
        {mode === "edit" && client ? (
          // Documento collaborativo live (Yjs + Hocuspocus, vedi updateClientAction):
          // il contenuto NON viaggia più con il form, lo persiste il sidecar.
          <RichField
            key={client.id}
            mode="edit"
            entity="client"
            id={client.id}
            field="notes"
            fallbackValue={client.notes ?? ""}
            minHeightPx={150}
            imageUpload={{ entityType: "client", entityId: client.id }}
          />
        ) : (
          <RichField
            mode="create"
            name="notes"
            defaultValue={client?.notes ?? ""}
            minHeightPx={150}
          />
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : mode === "create" ? "Crea cliente" : "Salva"}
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
