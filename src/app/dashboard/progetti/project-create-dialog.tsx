"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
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
import { createProjectAction, type ProjectFormState } from "./actions";

const FORM_ID = "project-create-form";

export function ProjectCreateDialog({
  clients,
}: {
  clients: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createProjectAction,
    {} as ProjectFormState,
  );
  const [clientId, setClientId] = useState("");

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo progetto
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo progetto"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea progetto"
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
              <Label htmlFor="pc-client">Cliente *</Label>
              <Combobox
                id="pc-client"
                name="clientId"
                value={clientId}
                onValueChange={setClientId}
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                placeholder="Seleziona cliente…"
                searchPlaceholder="Cerca cliente…"
                className="w-full"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pc-name">Nome *</Label>
              <Input id="pc-name" name="name" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pc-status">Stato</Label>
              <Select name="status" defaultValue="draft">
                <SelectTrigger id="pc-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions("project", ["archived"]).map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pc-budget">Budget €</Label>
              <Input id="pc-budget" name="budgetAmount" type="number" min="0" step="1" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pc-start">Data inizio</Label>
              <Input id="pc-start" name="startDate" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pc-end">Data fine</Label>
              <Input id="pc-end" name="endDate" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pc-hours">Ore stimate</Label>
              <Input id="pc-hours" name="estimatedHours" type="number" min="0" />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Descrizione</Label>
            <RichField mode="create" name="description" minHeightPx={120} />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
