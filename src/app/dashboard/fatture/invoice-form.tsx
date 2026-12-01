"use client";

import { useState } from "react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RichField } from "@/components/editor/rich-field";
import type { InvoicingMode } from "@/generated/prisma/client";
import { issuerFieldLabel } from "@/lib/invoicing-labels";
import type { InvoiceWithLines } from "@/modules/invoices/invoice.types";
import { LineItemsEditor } from "../_components/line-items-editor";
import { useActionSuccess } from "../_components/use-action-success";
import { useActionToast } from "../_components/use-action-toast";
import {
  createInvoiceAction,
  updateInvoiceAction,
  type InvoiceFormState,
} from "./actions";

const initialState: InvoiceFormState = {};

export function InvoiceForm({
  mode,
  invoice,
  clients,
  users,
  currentUserName,
  defaultTaxRate,
  defaultClientId,
  fixedProjectId,
  onSaved,
  invoicingMode,
}: {
  mode: "create" | "edit";
  invoice?: InvoiceWithLines;
  clients: { id: string; name: string }[];
  users: { id: string; name: string }[];
  currentUserName: string;
  /** IVA % precompilata su una nuova fattura (impostazioni, 0 se forfettario). */
  defaultTaxRate: number;
  /** Cliente preselezionato in creazione (es. azione rapida della scheda cliente). */
  defaultClientId?: string;
  /** Progetto deciso dal contesto (azione rapida della pagina progetto): vale
   * solo in creazione, viaggia come hidden input "projectId". */
  fixedProjectId?: string;
  /** Salvataggio riuscito in modifica (il dialog della scheda fattura si chiude). */
  onSaved?: () => void;
  /** In modalità azienda la persona scelta è la responsabile, non l'emittente. */
  invoicingMode: InvoicingMode;
}) {
  const action = mode === "create" ? createInvoiceAction : updateInvoiceAction;
  const [state, formAction, pending] = useFormAction(action, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  useActionSuccess(state, () => onSaved?.());
  const [clientId, setClientId] = useState(invoice?.clientId ?? defaultClientId ?? "");
  const [issuedByUserId, setIssuedByUserId] = useState(invoice?.issuedByUserId ?? "");
  // Campi controllati: React 19 resetta i campi non controllati (defaultValue/
  // defaultChecked) di un <form action={fn}> dopo un submit riuscito — la
  // marca da bollo (e gli altri numerici sotto) tornerebbero visivamente al
  // valore del primo mount pur essendo il salvataggio andato a buon fine.
  const [dueDate, setDueDate] = useState(
    invoice?.dueDate ? new Date(invoice.dueDate).toISOString().slice(0, 10) : "",
  );
  const [discountAmount, setDiscountAmount] = useState(
    String(invoice?.discountAmount ?? 0),
  );
  const [taxRate, setTaxRate] = useState(
    String(invoice?.taxRate ?? defaultTaxRate),
  );
  const [contributoPrevidenzialeRate, setContributoPrevidenzialeRate] = useState(
    String(invoice?.contributoPrevidenzialeRate ?? ""),
  );
  const [marcaDaBolloApplied, setMarcaDaBolloApplied] = useState(
    invoice?.marcaDaBolloApplied ?? false,
  );

  return (
    <form action={formAction} className="space-y-8">
      {mode === "edit" && invoice ? (
        <>
          <input type="hidden" name="id" value={invoice.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={invoice.updatedAt.toISOString()}
          />
        </>
      ) : null}

      {mode === "create" && fixedProjectId ? (
        <input type="hidden" name="projectId" value={fixedProjectId} />
      ) : null}

      <section className="space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Dati documento
        </h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="if-client">Cliente</Label>
            <Combobox
              id="if-client"
              name="clientId"
              value={clientId}
              onValueChange={setClientId}
              options={clients.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="Seleziona…"
              searchPlaceholder="Cerca cliente…"
              className="w-full"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="if-user">{issuerFieldLabel(invoicingMode)}</Label>
            <Combobox
              id="if-user"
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
          <div className="space-y-1.5">
            <Label htmlFor="dueDate">Scadenza</Label>
            <Input
              id="dueDate"
              name="dueDate"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
        </div>
      </section>

      <LineItemsEditor
        idPrefix="inv"
        initialRows={
          invoice?.lines.map((l) => ({
            title: l.title,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountAmount: l.discountAmount,
          })) ?? []
        }
      />

      <section className="space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Totali e fiscalità
        </h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="discountAmount">Sconto doc. €</Label>
            <Input
              id="discountAmount"
              name="discountAmount"
              type="number"
              step="0.01"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="taxRate">IVA %</Label>
            <Input
              id="taxRate"
              name="taxRate"
              type="number"
              step="0.01"
              value={taxRate}
              onChange={(e) => setTaxRate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contributoPrevidenzialeRate">Contributo %</Label>
            <Input
              id="contributoPrevidenzialeRate"
              name="contributoPrevidenzialeRate"
              type="number"
              step="0.01"
              value={contributoPrevidenzialeRate}
              onChange={(e) => setContributoPrevidenzialeRate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="marcaDaBolloApplied">Marca da bollo</Label>
            <label
              htmlFor="marcaDaBolloApplied"
              className="flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3"
            >
              <input
                id="marcaDaBolloApplied"
                name="marcaDaBolloApplied"
                type="checkbox"
                checked={marcaDaBolloApplied}
                onChange={(e) => setMarcaDaBolloApplied(e.target.checked)}
                className="h-4 w-4"
              />
              <span className="text-sm text-muted-foreground">Applica bollo</span>
            </label>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Note
        </h3>
        <div>
          {mode === "edit" && invoice ? (
            // Documento collaborativo live (Yjs + Hocuspocus, vedi
            // updateInvoiceAction): il contenuto NON viaggia più con il form,
            // lo persiste il sidecar.
            <RichField
              key={invoice.id}
              mode="edit"
              entity="invoice"
              id={invoice.id}
              field="notes"
              fallbackValue={invoice.notes ?? ""}
              minHeightPx={120}
              imageUpload={{ entityType: "invoice", entityId: invoice.id }}
            />
          ) : (
            <RichField
              mode="create"
              name="notes"
              defaultValue={invoice?.notes ?? ""}
              minHeightPx={120}
            />
          )}
        </div>
      </section>

      <div className="flex items-center gap-3 border-t pt-5">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvataggio…" : mode === "create" ? "Crea fattura" : "Salva"}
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
