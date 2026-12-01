"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import type { CandidateData } from "@/modules/candidates/candidate.types";
import { useActionToast } from "../../_components/use-action-toast";
import { updateCandidateAction, type CandidateFormState } from "../actions";
import { CandidateFields } from "../candidate-fields";

export function CandidateForm({ candidate }: { candidate: CandidateData }) {
  const [state, action, pending] = useFormAction(updateCandidateAction, {} as CandidateFormState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="id" value={candidate.id} />
      <CandidateFields idPrefix="ce" candidate={candidate} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : "Salva"}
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
