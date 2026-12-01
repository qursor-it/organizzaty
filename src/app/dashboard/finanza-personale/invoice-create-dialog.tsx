"use client";

import { useEffect, useState } from "react";
import { PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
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
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, percentOf, roundMoney } from "@/lib/money";
import {
  createPersonalClientInlineAction,
  createPersonalInvoiceAction,
  type PfState,
} from "./actions";

const FORM_ID = "personal-invoice-create-form";

/**
 * Select "Conto di accredito" + input "Percentuale tasse %", con
 * l'anteprima di quanto arriva sul conto e quanto si accantona. Condiviso da
 * creazione (qui sotto) e modifica (invoice-row.tsx): stessa UI, stesso
 * calcolo (lib/money.percentOf) — mai duplicato a mano in due posti che
 * potrebbero scordarsi a vicenda.
 */
export function AccountTaxFields({
  idPrefix,
  accounts,
  toAccountId,
  onToAccountIdChange,
  taxPercent,
  onTaxPercentChange,
  amount,
}: {
  idPrefix: string;
  accounts: { id: string; name: string }[];
  toAccountId: string;
  onToAccountIdChange: (value: string) => void;
  taxPercent: string;
  onTaxPercentChange: (value: string) => void;
  amount: number;
}) {
  const taxAmount = percentOf(amount, Number(taxPercent) || 0);
  const netAmount = roundMoney(amount - taxAmount);
  return (
    <>
      <div className="space-y-2">
        <Label>Conto di accredito</Label>
        <Select value={toAccountId} onValueChange={onToAccountIdChange}>
          <SelectTrigger>
            <SelectValue placeholder="Seleziona conto" />
          </SelectTrigger>
          <SelectContent>
            {accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input type="hidden" name="toAccountId" value={toAccountId} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-tax-percent`}>Percentuale tasse %</Label>
        <Input
          id={`${idPrefix}-tax-percent`}
          name="taxPercent"
          type="number"
          min="0"
          max="100"
          step="0.5"
          value={taxPercent}
          onChange={(e) => onTaxPercentChange(e.target.value)}
          placeholder="es. 15"
        />
      </div>
      {amount > 0 ? (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          All&apos;incasso: {formatMoney(netAmount)} sul conto, {formatMoney(taxAmount)}{" "}
          accantonati sul conto tasse.
        </p>
      ) : null}
    </>
  );
}

/**
 * Creazione fattura personale: numero suggerito (modificabile), cliente
 * personale selezionabile o creabile al volo ("Nuovo cliente…"), conto di
 * accredito (default: conto principale personale) e percentuale tasse
 * (default: la tua aliquota generale).
 */
export function InvoiceCreateDialog({
  clients,
  suggestedNumber,
  defaultDate,
  accounts,
  defaultAccountId,
  defaultTaxPercent,
}: {
  clients: { id: string; name: string }[];
  suggestedNumber: string;
  defaultDate: string;
  accounts: { id: string; name: string }[];
  defaultAccountId: string;
  defaultTaxPercent: number | null;
}) {
  const [open, setOpen] = useState(false);
  // Clienti creati sul posto: si sommano alle props finché il refresh del
  // server non li include (props copiate in state diventerebbero stantie).
  const [created, setCreated] = useState<{ id: string; name: string }[]>([]);
  const clientOptions = [
    ...clients,
    ...created.filter((c) => !clients.some((x) => x.id === c.id)),
  ];
  const [clientChoice, setClientChoice] = useState(clients[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [toAccountId, setToAccountId] = useState(defaultAccountId);
  const [taxPercent, setTaxPercent] = useState(
    defaultTaxPercent != null ? String(defaultTaxPercent) : "",
  );
  const [state, action, pending] = useFormAction(
    createPersonalInvoiceAction,
    {} as PfState,
  );
  useActionToast(state);

  useActionSuccess(state, () => setOpen(false));

  useEffect(() => {
    if (open) {
      setClientChoice(clients[0]?.id ?? "");
      setAmount("");
      setToAccountId(defaultAccountId);
      setTaxPercent(defaultTaxPercent != null ? String(defaultTaxPercent) : "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function createClient(name: string) {
    const res = await createPersonalClientInlineAction(name);
    if (!res.client) {
      toast.error(res.error ?? "Errore nella creazione del cliente");
      return false;
    }
    setCreated((prev) => [...prev, res.client!]);
    setClientChoice(res.client.id);
    return true;
  }

  return (
    <>
      <Button className="flex-1 sm:flex-none" onClick={() => setOpen(true)}>
        <PlusCircle className="mr-2 h-4 w-4" />
        Crea nuova fattura personale
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title="Nuova fattura personale"
        footer={
          <ModalFormFooter
            formId={FORM_ID}
            submitLabel="Crea fattura"
            pendingLabel="Creazione…"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={FORM_ID} action={action}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="pf-number">Numero</Label>
              <Input
                id="pf-number"
                name="number"
                defaultValue={suggestedNumber}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pf-issue-date">Data emissione</Label>
              <Input
                id="pf-issue-date"
                name="issueDate"
                type="date"
                defaultValue={defaultDate}
                required
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Cliente</Label>
              <Combobox
                name="personalClientId"
                options={clientOptions.map((c) => ({ value: c.id, label: c.name }))}
                value={clientChoice}
                onValueChange={setClientChoice}
                placeholder="Seleziona cliente"
                searchPlaceholder="Cerca o crea cliente…"
                onCreate={createClient}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pf-description">Descrizione</Label>
              <Input
                id="pf-description"
                name="description"
                placeholder="Es. Consulenza sviluppo sito"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pf-amount">Importo (€)</Label>
              <Input
                id="pf-amount"
                name="amount"
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
            <AccountTaxFields
              idPrefix="pf"
              accounts={accounts}
              toAccountId={toAccountId}
              onToAccountIdChange={setToAccountId}
              taxPercent={taxPercent}
              onTaxPercentChange={setTaxPercent}
              amount={Number(amount) || 0}
            />
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="pf-notes">Note</Label>
              <Textarea id="pf-notes" name="notes" rows={2} />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
