"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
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
import { useActionSuccess } from "../_components/use-action-success";
import { useActionToast } from "../_components/use-action-toast";
import type { ProjectData } from "@/modules/projects/project.types";
import {
  createProjectAction,
  updateProjectAction,
  type ProjectFormState,
} from "./actions";

const initialState: ProjectFormState = {};

function toDateInput(d: Date | null | undefined): string {
  return d ? new Date(d).toISOString().slice(0, 10) : "";
}

export function ProjectForm({
  mode,
  project,
  clients,
  omitHeaderFields = false,
  onSaved,
}: {
  mode: "create" | "edit";
  project?: ProjectData;
  clients: { id: string; name: string }[];
  /**
   * Senza nome e stato: nella pagina progetto si modificano dall'header, e il
   * form (che ne avrebbe una copia ferma all'apertura) non deve sovrascriverli.
   * L'action salva solo i campi presenti.
   */
  omitHeaderFields?: boolean;
  /** Dopo un salvataggio riuscito (es. chiudere il dialog che contiene il form). */
  onSaved?: () => void;
}) {
  const action = mode === "create" ? createProjectAction : updateProjectAction;
  const [state, formAction, pending] = useFormAction(action, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => onSaved?.());
  const [clientId, setClientId] = useState(project?.clientId ?? "");

  return (
    <form action={formAction} className="space-y-6">
      {mode === "edit" && project ? (
        <input type="hidden" name="id" value={project.id} />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="pf-client">Cliente</Label>
          <Combobox
            id="pf-client"
            name="clientId"
            value={clientId}
            onValueChange={setClientId}
            options={clients.map((c) => ({ value: c.id, label: c.name }))}
            placeholder="Seleziona…"
            searchPlaceholder="Cerca cliente…"
            className="w-full"
          />
        </div>
        {omitHeaderFields ? null : (
          <>
            <div className="space-y-2">
              <Label htmlFor="name">Nome</Label>
              <Input id="name" name="name" defaultValue={project?.name ?? ""} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pf-status">Stato</Label>
              <Select name="status" defaultValue={project?.status ?? "draft"}>
                <SelectTrigger id="pf-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions("project").map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        <div className="space-y-2">
          <Label htmlFor="startDate">Inizio</Label>
          <Input id="startDate" name="startDate" type="date" defaultValue={toDateInput(project?.startDate)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="endDate">Fine</Label>
          <Input id="endDate" name="endDate" type="date" defaultValue={toDateInput(project?.endDate)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="estimatedHours">Ore stimate</Label>
          <Input id="estimatedHours" name="estimatedHours" type="number" defaultValue={project?.estimatedHours ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="billedHours">Ore fatturate</Label>
          <Input id="billedHours" name="billedHours" type="number" min={0} step="any" defaultValue={project?.billedHours ?? ""} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="budgetAmount">Budget €</Label>
          <Input id="budgetAmount" name="budgetAmount" type="number" defaultValue={project?.budgetAmount ?? ""} />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Descrizione</Label>
        {mode === "edit" && project ? (
          // Documento collaborativo live (Yjs + Hocuspocus, vedi updateProjectAction):
          // il contenuto NON viaggia più con il form, lo persiste il sidecar.
          <RichField
            key={project.id}
            mode="edit"
            entity="project"
            id={project.id}
            field="description"
            fallbackValue={project.description ?? ""}
            minHeightPx={150}
            imageUpload={{ entityType: "project", entityId: project.id }}
          />
        ) : (
          <RichField
            mode="create"
            name="description"
            defaultValue={project?.description ?? ""}
            minHeightPx={150}
          />
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : mode === "create" ? "Crea progetto" : "Salva"}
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
