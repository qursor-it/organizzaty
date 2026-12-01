"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { Textarea } from "@/components/ui/textarea";
import { utcToWallInput } from "@/lib/datetime";
import { statusOptions } from "@/lib/status-badge";
import type { InterviewData } from "@/modules/candidates/candidate.types";
import { useActionSuccess } from "../../_components/use-action-success";
import { useActionToast } from "../../_components/use-action-toast";
import {
  createInterviewAction,
  updateInterviewAction,
  type CandidateFormState,
} from "../actions";

export interface UserOption {
  id: string;
  name: string;
}

/**
 * Nuovo colloquio o modifica di uno esistente. Chi conduce si sceglie tra gli
 * utenti del team; in creazione, con la data, si può aggiungere l'evento al
 * calendario (chi conduce ne diventa partecipante).
 */
export function InterviewDialog({
  open,
  onOpenChange,
  candidateId,
  interview,
  users,
  canUseCalendar,
  defaultTitle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateId: string;
  interview?: InterviewData;
  users: UserOption[];
  canUseCalendar: boolean;
  defaultTitle: string;
}) {
  const editing = interview !== undefined;
  const formId = editing ? `interview-edit-${interview.id}` : "interview-create";
  const [state, action, pending] = useFormAction(
    editing ? updateInterviewAction : createInterviewAction,
    {} as CandidateFormState,
  );
  const [interviewerIds, setInterviewerIds] = useState<string[]>(interview?.interviewerIds ?? []);
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => onOpenChange(false));

  function toggle(id: string, checked: boolean) {
    setInterviewerIds((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? "Modifica colloquio" : "Nuovo colloquio"}
      className="sm:max-w-xl"
      footer={
        <ModalFormFooter
          formId={formId}
          submitLabel={editing ? "Salva" : "Aggiungi colloquio"}
          pending={pending}
          onCancel={() => onOpenChange(false)}
          error={state?.error}
        />
      }
    >
      <form id={formId} action={action} className="space-y-4">
        {editing ? (
          <input type="hidden" name="id" value={interview.id} />
        ) : (
          <input type="hidden" name="candidateId" value={candidateId} />
        )}
        {interviewerIds.map((id) => (
          <input key={id} type="hidden" name="interviewerIds" value={id} />
        ))}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${formId}-title`}>Titolo *</Label>
            <Input
              id={`${formId}-title`}
              name="title"
              required
              defaultValue={interview?.title ?? defaultTitle}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-when`}>Data e ora</Label>
            <Input
              id={`${formId}-when`}
              name="scheduledAt"
              type="datetime-local"
              defaultValue={interview?.scheduledAt ? utcToWallInput(interview.scheduledAt) : ""}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-duration`}>Durata (minuti)</Label>
            <Input
              id={`${formId}-duration`}
              name="durationMinutes"
              type="number"
              min={5}
              max={600}
              step={5}
              defaultValue={interview?.durationMinutes ?? ""}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${formId}-location`}>Luogo o link</Label>
            <Input
              id={`${formId}-location`}
              name="location"
              placeholder="es. Ufficio, o link della videochiamata"
              defaultValue={interview?.location ?? ""}
            />
          </div>
          {editing ? (
            <div className="space-y-2">
              <Label htmlFor={`${formId}-status`}>Stato</Label>
              <NativeSelect
                id={`${formId}-status`}
                name="status"
                defaultValue={interview.status}
              >
                {statusOptions("interview").map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ) : null}
        </div>

        {users.length > 0 ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Chi conduce</legend>
            <div className="grid max-h-40 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
              {users.map((u) => (
                <label key={u.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={interviewerIds.includes(u.id)}
                    onCheckedChange={(v) => toggle(u.id, v === true)}
                  />
                  {u.name}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor={`${formId}-notes`}>Note sul colloquio</Label>
          <Textarea id={`${formId}-notes`} name="notes" rows={3} defaultValue={interview?.notes ?? ""} />
        </div>

        {!editing && canUseCalendar ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox name="addToCalendar" />
            Aggiungi al calendario (serve la data)
          </label>
        ) : null}
      </form>
    </ResponsiveModal>
  );
}
