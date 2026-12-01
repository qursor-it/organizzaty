"use client";

import { useState } from "react";
import { PlusCircle } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { createCandidateAction, type CandidateFormState } from "./actions";
import { CandidateFields } from "./candidate-fields";

const FORM_ID = "candidate-create-form";

export function CandidateCreateDialog() {
  const [open, setOpen] = useState(false);
  // createCandidateAction fa redirect() alla scheda: il modal si chiude con la navigazione.
  const [state, action, pending] = useFormAction(createCandidateAction, {} as CandidateFormState);

  return (
    <>
      <Button writes onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Nuovo candidato
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuovo candidato"
        className="sm:max-w-xl"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea candidato"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state?.error}
          />
        }
      >
        <form id={FORM_ID} action={action}>
          <CandidateFields idPrefix="cc" />
        </form>
      </ResponsiveModal>
    </>
  );
}
