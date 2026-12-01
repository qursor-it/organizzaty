"use client";

import { useEffect, useRef, useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RichField } from "@/components/editor/rich-field";
import type { InvoicingMode } from "@/generated/prisma/client";
import { issuerFieldLabel } from "@/lib/invoicing-labels";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { LineItemsEditor } from "../_components/line-items-editor";
import { useActionToast } from "../_components/use-action-toast";
import {
  createQuoteAction,
  updateQuoteAction,
  type QuoteFormState,
} from "./actions";

const initialState: QuoteFormState = {};

export function QuoteForm({
  mode,
  quote,
  clients,
  users,
  currentUserName,
  defaultTaxRate,
  defaultClientId,
  fixedProjectId,
  formId,
  hideSubmit = false,
  onStatusChange,
  invoicingMode,
}: {
  mode: "create" | "edit";
  quote?: QuoteWithLines;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  currentUserName: string;
  /** IVA % precompilata su un nuovo preventivo (impostazioni, 0 se forfettario). */
  defaultTaxRate: number;
  /** Cliente preselezionato in creazione (es. azione rapida della scheda cliente). */
  defaultClientId?: string;
  /** Progetto deciso dal contesto (azione rapida della pagina progetto): vale
   * solo in creazione, viaggia come hidden input "projectId". */
  fixedProjectId?: string;
  /** Id del <form>, così un bottone fuori dal form può inviarlo via
   * `form="…"` — è come il footer fisso di ResponsiveModal fa il submit. */
  formId?: string;
  /** Nasconde la barra di submit interna, quando il bottone vive già fuori. */
  hideSubmit?: boolean;
  /** Riporta pending ed errore a chi rende il bottone fuori dal form: da lì
   * lo stato dell'action non sarebbe visibile. */
  onStatusChange?: (pending: boolean, error?: string) => void;
  /** In modalità azienda la persona scelta è la responsabile, non l'emittente. */
  invoicingMode: InvoicingMode;
}) {
  const action = mode === "create" ? createQuoteAction : updateQuoteAction;
  const [state, formAction, pending] = useFormAction(action, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  const [clientId, setClientId] = useState(quote?.clientId ?? defaultClientId ?? "");
  const [issuedByUserId, setIssuedByUserId] = useState(quote?.issuedByUserId ?? "");

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  useEffect(() => {
    onStatusChangeRef.current?.(pending, state.error);
  }, [pending, state.error]);

  return (
    <form id={formId} action={formAction} className="space-y-6">
      {mode === "edit" && quote ? (
        <>
          <input type="hidden" name="id" value={quote.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={quote.updatedAt.toISOString()}
          />
        </>
      ) : null}

      {mode === "create" && fixedProjectId ? (
        <input type="hidden" name="projectId" value={fixedProjectId} />
      ) : null}

      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">
          Dati documento
        </h3>
        <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="clientId">Cliente</Label>
          <Combobox
            id="clientId"
            name="clientId"
            value={clientId}
            onValueChange={setClientId}
            options={clients.map((c) => ({ value: c.id, label: c.name }))}
            placeholder="Seleziona…"
            searchPlaceholder="Cerca cliente…"
            className="w-full"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="issuedByUserId">{issuerFieldLabel(invoicingMode)}</Label>
          <Combobox
            id="issuedByUserId"
            name="issuedByUserId"
            value={issuedByUserId}
            onValueChange={setIssuedByUserId}
            options={[
              { value: "", label: currentUserName },
              ...users.map((u) => ({ value: u.id, label: u.name })),
            ]}
            placeholder={currentUserName}
            searchPlaceholder="Cerca utente…"
            className="w-full"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="title">Titolo</Label>
          <Input id="title" name="title" defaultValue={quote?.title ?? ""} />
        </div>
        </div>
      </section>

      <LineItemsEditor
        idPrefix="quote"
        initialRows={
          quote?.lines.map((l) => ({
            title: l.title,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountAmount: l.discountAmount,
          })) ?? []
        }
      />

      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">
          Totali e fiscalità
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="discountAmount">Sconto doc. €</Label>
            <Input
              id="discountAmount"
              name="discountAmount"
              type="number"
              step="0.01"
              defaultValue={quote?.discountAmount ?? 0}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="taxRate">IVA % (ordinari)</Label>
            <Input
              id="taxRate"
              name="taxRate"
              type="number"
              step="0.01"
              defaultValue={quote?.taxRate ?? defaultTaxRate}
            />
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-muted-foreground">
          Note e termini
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Note</Label>
            {mode === "edit" && quote ? (
              // Documento collaborativo live (Yjs + Hocuspocus, vedi
              // updateQuoteAction): il contenuto NON viaggia più con il form,
              // lo persiste il sidecar.
              <RichField
                key={`${quote.id}-notes`}
                mode="edit"
                entity="quote"
                id={quote.id}
                field="notes"
                fallbackValue={quote.notes ?? ""}
                minHeightPx={120}
                imageUpload={{ entityType: "quote", entityId: quote.id }}
              />
            ) : (
              <RichField
                mode="create"
                name="notes"
                defaultValue={quote?.notes ?? ""}
                minHeightPx={120}
              />
            )}
          </div>
          <div className="space-y-2">
            <Label>Termini</Label>
            {mode === "edit" && quote ? (
              <RichField
                key={`${quote.id}-terms`}
                mode="edit"
                entity="quote"
                id={quote.id}
                field="terms"
                fallbackValue={quote.terms ?? ""}
                minHeightPx={120}
                imageUpload={{ entityType: "quote", entityId: quote.id }}
              />
            ) : (
              <RichField
                mode="create"
                name="terms"
                defaultValue={quote?.terms ?? ""}
                minHeightPx={120}
              />
            )}
          </div>
        </div>
      </section>

      {hideSubmit ? null : (
        <div className="flex items-center gap-3 border-t pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Salvataggio…" : mode === "create" ? "Crea preventivo" : "Salva"}
          </Button>
          {state.error ? (
            <span className="text-sm text-destructive" role="alert">
              {state.error}
            </span>
          ) : null}
        </div>
      )}
    </form>
  );
}
