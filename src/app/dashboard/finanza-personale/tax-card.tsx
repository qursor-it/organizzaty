"use client";

import { useState } from "react";
import { Landmark, Pencil, PlusCircle } from "lucide-react";
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModalFormFooter, ResponsiveModal } from "@/components/ui/responsive-modal";
import { Textarea } from "@/components/ui/textarea";
import { formatRome } from "@/lib/datetime";
import { formatMoney } from "@/lib/money";
import {
  createPersonalTaxPaymentAction,
  deletePersonalTaxPaymentAction,
  updateTaxRatesAction,
  type PfState,
} from "./actions";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

export interface TaxPaymentView {
  id: string;
  amount: number;
  paidAt: string;
  note: string | null;
}

/**
 * Card "Conto tasse": le due percentuali di accantonamento (modificabili
 * inline), il riepilogo accantonato/versato/da pagare e i versamenti
 * dell'anno con registrazione rapida.
 */
export function TaxCard({
  year,
  personalTaxRate,
  companyTaxRate,
  showCompanyRate,
  taxAccrued,
  taxPaid,
  taxDue,
  payments,
  defaultDate,
  taxAccount,
}: {
  year: number;
  personalTaxRate: number | null;
  companyTaxRate: number | null;
  /** Falso in modalità azienda: la persona non incassa fatture aziendali. */
  showCompanyRate: boolean;
  taxAccrued: number;
  taxPaid: number;
  taxDue: number;
  payments: TaxPaymentView[];
  defaultDate: string;
  /** Conto tasse scelto (da AccountsCard), per la copertura del "da pagare". */
  taxAccount?: { name: string; balance: number | null } | null;
}) {
  const [editingRates, setEditingRates] = useState(
    personalTaxRate === null && (!showCompanyRate || companyTaxRate === null),
  );
  const [ratesState, ratesAction, ratesPending] = useFormAction(
    updateTaxRatesAction,
    {} as PfState,
  );
  useActionToast(ratesState);
  useActionSuccess(ratesState, () => setEditingRates(false));

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-muted-foreground" />
              Conto tasse {year}
            </CardTitle>
            <CardDescription>
              {showCompanyRate
                ? "Accantonamento calcolato sull'incassato, con percentuali separate per fatture personali e aziendali."
                : "Accantonamento calcolato sull'incassato delle fatture personali."}
            </CardDescription>
          </div>
          <RegisterPaymentDialog defaultDate={defaultDate} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Percentuali: vista compatta o form di modifica. */}
        {editingRates ? (
          <form action={ratesAction} className="space-y-3 rounded-md border bg-muted/30 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rate-personal">% su fatture personali</Label>
                <Input
                  id="rate-personal"
                  name="personalTaxRate"
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  defaultValue={personalTaxRate ?? 30}
                />
              </div>
              {showCompanyRate ? (
                <div className="space-y-1.5">
                  <Label htmlFor="rate-company">% su fatture aziendali</Label>
                  <Input
                    id="rate-company"
                    name="companyTaxRate"
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    defaultValue={companyTaxRate ?? 20}
                  />
                </div>
              ) : null}
            </div>
            {ratesState.error ? (
              <p className="text-sm text-destructive">{ratesState.error}</p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingRates(false)}
              >
                Annulla
              </Button>
              <Button type="submit" size="sm" disabled={ratesPending}>
                Salva percentuali
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setEditingRates(true)}
            className="group flex w-full items-center justify-between rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50"
            title="Modifica le percentuali"
          >
            <span className="text-sm text-muted-foreground">
              Personale{" "}
              <span className="font-medium text-foreground">
                {personalTaxRate ?? 0}%
              </span>
              {showCompanyRate ? (
                <>
                  {" · "}Aziendale{" "}
                  <span className="font-medium text-foreground">
                    {companyTaxRate ?? 0}%
                  </span>
                </>
              ) : null}
            </span>
            <Pencil className="h-3.5 w-3.5 text-muted-foreground/50 transition-colors group-hover:text-foreground" />
          </button>
        )}

        {/* Riepilogo. */}
        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md bg-muted/40 p-2">
            <dt className="text-xs text-muted-foreground">Accantonato</dt>
            <dd className="text-sm font-semibold tabular-nums">
              {formatMoney(taxAccrued)}
            </dd>
          </div>
          <div className="rounded-md bg-muted/40 p-2">
            <dt className="text-xs text-muted-foreground">Versato</dt>
            <dd className="text-sm font-semibold tabular-nums">
              {formatMoney(taxPaid)}
            </dd>
          </div>
          <div className="rounded-md bg-muted/40 p-2">
            <dt className="text-xs text-muted-foreground">Da pagare</dt>
            <dd
              className={cn(
                "text-sm font-semibold tabular-nums",
                taxDue > 0 ? TONE_FG_CLASS.warning : TONE_FG_CLASS.success,
              )}
            >
              {formatMoney(taxDue)}
            </dd>
          </div>
        </dl>

        {/* Copertura: saldo del conto tasse vs "da pagare". */}
        {taxAccount ? (
          <div className="rounded-md border px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              Sul conto «{taxAccount.name}»:{" "}
            </span>
            {taxAccount.balance === null ? (
              <span className="font-medium">—</span>
            ) : (
              <>
                <span className="font-medium tabular-nums">
                  {formatMoney(taxAccount.balance)}
                </span>
                {taxDue > 0 ? (
                  taxAccount.balance >= taxDue ? (
                    <span className={cn("ml-1.5", TONE_FG_CLASS.success)}>
                      · copre il da pagare
                    </span>
                  ) : (
                    <span className={cn("ml-1.5", TONE_FG_CLASS.warning)}>
                      · mancano {formatMoney(taxDue - taxAccount.balance)}
                    </span>
                  )
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {/* Versamenti dell'anno. */}
        {payments.length > 0 ? (
          <ul className="space-y-1">
            {payments.map((p) => (
              <li
                key={p.id}
                className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
              >
                <span className="tabular-nums font-medium">
                  {formatMoney(p.amount)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatRome(new Date(p.paidAt), {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                  {p.note ? ` · ${p.note}` : ""}
                </span>
                <span className="ml-auto">
                  <ConfirmDeleteButton
                    id={p.id}
                    action={deletePersonalTaxPaymentAction}
                    title="Eliminare questo versamento?"
                    description="L'importo tornerà a comparire tra le tasse da pagare."
                    success="Versamento eliminato"
                    iconOnly
                    label="Elimina versamento"
                  />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            Nessun versamento registrato nel {year}: quando paghi (es. F24),
            registralo qui per scalare il «da pagare».
          </p>
        )}
      </CardContent>
    </Card>
  );
}

const FORM_ID = "tax-payment-form";

function RegisterPaymentDialog({ defaultDate }: { defaultDate: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    createPersonalTaxPaymentAction,
    {} as PfState,
  );
  useActionToast(state);
  useActionSuccess(state, () => setOpen(false));

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PlusCircle className="mr-1.5 h-3.5 w-3.5" />
        Versamento
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Registra versamento tasse"
        className="sm:max-w-xs"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Registra"
            pendingLabel="Salvataggio…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={FORM_ID} action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="tax-amount">Importo (€)</Label>
            <Input
              id="tax-amount"
              name="amount"
              type="number"
              step="0.01"
              min="0.01"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tax-date">Data</Label>
            <Input
              id="tax-date"
              name="paidAt"
              type="date"
              defaultValue={defaultDate}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="tax-note">Nota</Label>
            <Textarea id="tax-note" name="note" rows={2} placeholder="Es. F24 acconto" />
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
