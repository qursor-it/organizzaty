"use client";

import { useEffect, useState } from "react";
import { PlusCircle } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { RichTextInput } from "@/components/editor/rich-text-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { Switch } from "@/components/ui/switch";
import {
  createClauseTemplateAction,
  updateClauseTemplateAction,
  type ClauseTemplateState,
} from "./actions";

/** Clausola in modifica; assente in creazione. */
export interface ClauseTemplateFormValues {
  id: string;
  title: string;
  bodyHtml: string;
  isActive: boolean;
}

function noop(): void {}

/**
 * Dialog di creazione/modifica di una clausola della libreria.
 *
 * Il corpo è un `RichTextInput` (campo Tiptap controllato): non partecipa da sé
 * al form, quindi l'HTML viaggia in un `<input type="hidden">`. Stesso motivo
 * per `isActive`: uno Switch non spedito resta assente dal FormData, e
 * l'action non saprebbe distinguere "disattiva" da "non toccare" —
 * l'hidden manda sempre "true"/"false".
 */
export function ClauseTemplateDialog({
  template,
  open: openProp,
  onOpenChange,
}: {
  template?: ClauseTemplateFormValues;
  /**
   * Apertura controllata dal chiamante (il menu di riga apre la modifica da una
   * voce di menu). Passandola, il bottone "Nuova clausola" non viene reso.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [selfOpen, setSelfOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : selfOpen;
  const setOpen = controlled ? (onOpenChange ?? noop) : setSelfOpen;

  const [state, formAction, pending] = useFormAction(
    template ? updateClauseTemplateAction : createClauseTemplateAction,
    {} as ClauseTemplateState,
  );
  useActionToast(state);
  useActionSuccess(state, () => setOpen(false));

  const [title, setTitle] = useState(template?.title ?? "");
  const [bodyHtml, setBodyHtml] = useState(template?.bodyHtml ?? "");
  const [isActive, setIsActive] = useState(template?.isActive ?? true);

  // Riallineamento a ogni apertura: senza, un annullamento lascerebbe il testo
  // abbandonato dentro al dialog e lo riproporrebbe alla riapertura.
  const initialTitle = template?.title ?? "";
  const initialBody = template?.bodyHtml ?? "";
  const initialActive = template?.isActive ?? true;
  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    setBodyHtml(initialBody);
    setIsActive(initialActive);
  }, [open, initialTitle, initialBody, initialActive]);

  const formId = template ? `clause-edit-${template.id}` : "clause-create";
  const incomplete = title.trim() === "" || bodyHtml.trim() === "";

  return (
    <>
      {controlled ? null : (
        <Button writes onClick={() => setOpen(true)}>
          <PlusCircle className="mr-2 h-4 w-4" />
          Nuova clausola
        </Button>
      )}
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={template ? "Modifica clausola" : "Nuova clausola"}
        description="Il testo salvato qui viene copiato nel preventivo al momento dell'inserimento."
        className="sm:max-w-2xl"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel={template ? "Salva modifiche" : "Crea clausola"}
            pendingLabel="Salvataggio…"
            pending={pending}
            disabled={incomplete}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={formAction} className="space-y-4">
          {template ? <input type="hidden" name="id" value={template.id} /> : null}
          <input type="hidden" name="bodyHtml" value={bodyHtml} />
          <input type="hidden" name="isActive" value={isActive ? "true" : "false"} />

          <div className="space-y-2">
            <Label htmlFor={`${formId}-title`}>Titolo *</Label>
            <Input
              id={`${formId}-title`}
              name="title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Es. Modalità di pagamento"
              maxLength={500}
              required
            />
          </div>

          <div className="space-y-2">
            {/* Niente htmlFor: l'editor non è un campo nativo, l'etichetta
                accessibile gliela dà `ariaLabel` (come in quote-form.tsx). */}
            <Label>Testo *</Label>
            <RichTextInput
              value={bodyHtml}
              onChange={setBodyHtml}
              placeholder="Scrivi il testo della clausola…"
              ariaLabel="Testo della clausola"
              minHeightPx={200}
            />
          </div>

          {template ? (
            <div className="flex items-center justify-between gap-3 rounded-md border p-3">
              <div>
                <Label htmlFor={`${formId}-active`} className="text-sm font-medium">
                  Attiva
                </Label>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Le clausole disattivate restano in libreria ma non si possono
                  inserire in un preventivo.
                </p>
              </div>
              <Switch
                id={`${formId}-active`}
                checked={isActive}
                onCheckedChange={setIsActive}
              />
            </div>
          ) : null}
        </form>
      </ResponsiveModal>
    </>
  );
}
