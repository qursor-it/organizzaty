"use client";

import { useRef, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../../_components/use-action-toast";
import { useActionSuccess } from "../../_components/use-action-success";
import {
  createProjectTaskAction,
  type ProjectTaskState,
} from "./actions";
import { PROJECT_TASK_ADD_INPUT_ID } from "./project-events";

const PRIORITIES = statusOptions("priority");

/**
 * Aggiunta rapida di un task al progetto. Il task nasce sulla board del
 * progetto (`defaultWorkspaceId`, v. getProjectTaskStats): senza workspace non
 * comparirebbe su nessuna kanban. Con più board di team, un selettore accanto
 * al campo permette di sceglierne un'altra.
 */
export function ProjectTaskAdd({
  projectId,
  clientId,
  users,
  workspaces,
  defaultWorkspaceId,
}: {
  projectId: string;
  clientId: string;
  users: { id: string; name: string }[];
  /** Board di team (id + nome) su cui può nascere il task. */
  workspaces: { id: string; name: string }[];
  defaultWorkspaceId: string | null;
}) {
  const [state, action, pending] = useFormAction(
    createProjectTaskAction,
    {} as ProjectTaskState,
  );
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const formRef = useRef<HTMLFormElement>(null);
  const [assignedToId, setAssignedToId] = useState("");
  const [workspaceId, setWorkspaceId] = useState(defaultWorkspaceId ?? "");
  // Il Select Radix (Priorità) non risponde a form.reset(): rimontiamolo cambiando key.
  const [resetKey, setResetKey] = useState(0);

  useActionSuccess(state, () => {
    formRef.current?.reset();
    setAssignedToId("");
    setResetKey((k) => k + 1);
    // Il focus resta sul titolo: si aggiungono spesso più task di fila.
    document.getElementById(PROJECT_TASK_ADD_INPUT_ID)?.focus();
  });

  return (
    <form ref={formRef} action={action} className="space-y-1.5">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          id={PROJECT_TASK_ADD_INPUT_ID}
          name="title"
          placeholder="Nuovo task…"
          aria-label="Titolo del nuovo task"
          required
          className="sm:flex-1"
        />
        {/* Su telefono una griglia: assegnatario su una riga, priorità e
            scadenza affiancate sotto; in riga il combobox si schiacciava. */}
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Combobox
            aria-label="Assegnatario"
            name="assignedToId"
            value={assignedToId}
            onValueChange={setAssignedToId}
            options={[
              { value: "", label: "Non assegnato" },
              ...users.map((u) => ({ value: u.id, label: u.name })),
            ]}
            placeholder="Non assegnato"
            searchPlaceholder="Cerca utente…"
            className="col-span-2 w-full sm:w-40"
          />
          <Select key={`p-${resetKey}`} name="priority" defaultValue="medium">
            <SelectTrigger className="w-full sm:w-28" aria-label="Priorità">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITIES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="date"
            name="dueDate"
            aria-label="Scadenza"
            title="Scadenza"
            className="w-full sm:w-36"
          />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "…" : "Aggiungi"}
        </Button>
      </div>
      {workspaces.length > 1 || state.error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          {state.error ? (
            <span className="text-sm text-destructive" role="alert">
              {state.error}
            </span>
          ) : (
            <span />
          )}
          {workspaces.length > 1 ? (
            <label className="flex items-center gap-1.5">
              <span>Sulla board</span>
              <Select value={workspaceId} onValueChange={setWorkspaceId}>
                <SelectTrigger className="h-7 w-auto border-0 px-2 text-xs shadow-none" aria-label="Board">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
