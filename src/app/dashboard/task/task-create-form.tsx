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
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { createTaskAction, type TaskFormState } from "./actions";

const initialState: TaskFormState = {};

const STATUSES = statusOptions("task", ["archived"]);
const PRIORITIES = statusOptions("priority");

export function TaskCreateForm({
  projects,
  users,
}: {
  projects: { id: string; name: string }[];
  users: { id: string; name: string }[];
}) {
  const [state, action, pending] = useFormAction(createTaskAction, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const [projectId, setProjectId] = useState("");
  const [assignedToId, setAssignedToId] = useState("");

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2 sm:col-span-3">
          <Label htmlFor="title">Titolo</Label>
          <Input id="title" name="title" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="projectId">Progetto</Label>
          <Combobox
            id="projectId"
            name="projectId"
            value={projectId}
            onValueChange={setProjectId}
            options={[
              { value: "", label: "—" },
              ...projects.map((p) => ({ value: p.id, label: p.name })),
            ]}
            placeholder="—"
            searchPlaceholder="Cerca progetto…"
            className="w-full"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="assignedToId">Assegnatario</Label>
          <Combobox
            id="assignedToId"
            name="assignedToId"
            value={assignedToId}
            onValueChange={setAssignedToId}
            options={[
              { value: "", label: "Nessuno" },
              ...users.map((u) => ({ value: u.id, label: u.name })),
            ]}
            placeholder="Nessuno"
            searchPlaceholder="Cerca utente…"
            className="w-full"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="priority">Priorità</Label>
          <Select name="priority" defaultValue="medium">
            <SelectTrigger id="priority" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {PRIORITIES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="status">Stato</Label>
          <Select name="status" defaultValue="todo">
            <SelectTrigger id="status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="dueDate">Scadenza</Label>
          <Input id="dueDate" name="dueDate" type="date" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="estimatedHours">Ore stimate</Label>
          <Input id="estimatedHours" name="estimatedHours" type="number" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="actualHours">Ore effettive</Label>
          <Input id="actualHours" name="actualHours" type="number" defaultValue="0" />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Creazione…" : "Crea task"}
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
