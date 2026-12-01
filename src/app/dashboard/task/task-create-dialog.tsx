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
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { useActionSuccess } from "../_components/use-action-success";
import { createTaskAction, type TaskFormState } from "./actions";

const TASK_STATUS_LABELS = statusOptions("task", ["archived"]);
const TASK_PRIORITY_LABELS = statusOptions("priority");

const FORM_ID = "task-create-form";

export function TaskCreateDialog({
  projects,
  users,
}: {
  projects: { id: string; name: string }[];
  users: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createTaskAction,
    {} as TaskFormState,
  );
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const [projectId, setProjectId] = useState("");
  const [assignedToId, setAssignedToId] = useState("");

  useActionSuccess(state, () => {
    setOpen(false);
    setProjectId("");
    setAssignedToId("");
  });

  return (
    <>
      <Button type="button" writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo task
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo task"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea task"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="tc-title">Titolo *</Label>
            <Input id="tc-title" name="title" required />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="tc-project">Progetto</Label>
              <Combobox
                id="tc-project"
                name="projectId"
                value={projectId}
                onValueChange={setProjectId}
                options={[
                  { value: "", label: "Nessuno" },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
                placeholder="Nessuno"
                searchPlaceholder="Cerca progetto…"
                className="w-full"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-user">Assegnatario</Label>
              <Combobox
                id="tc-user"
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
              <Label htmlFor="tc-priority">Priorità</Label>
              <Select name="priority" defaultValue="medium">
                <SelectTrigger id="tc-priority" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {TASK_PRIORITY_LABELS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-status">Stato</Label>
              <Select name="status" defaultValue="todo">
                <SelectTrigger id="tc-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {TASK_STATUS_LABELS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-due">Scadenza</Label>
              <Input id="tc-due" name="dueDate" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tc-hours">Ore stimate</Label>
              <Input id="tc-hours" name="estimatedHours" type="number" min="0" step="0.5" />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
