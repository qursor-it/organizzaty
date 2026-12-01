"use client";

import { isRowOpenClick } from "../_components/link-table-row";
import { useState } from "react";
import { CalendarClock, CheckCircle2, Pencil, RotateCcw, XCircle } from "lucide-react";
import { ConfirmDeleteButton } from "@/app/dashboard/_components/confirm-delete-button";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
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
import { TableCell, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatRome } from "@/lib/datetime";
import { formatMoney } from "@/lib/money";
import { StatusBadge, TONE_FG_CLASS } from "@/lib/status-badge";
import { AccountTaxFields } from "./invoice-create-dialog";
import {
  deletePersonalInvoiceAction,
  setPersonalInvoiceStatusAction,
  updatePersonalInvoiceAction,
  type PfState,
} from "./actions";

export interface PersonalInvoiceView {
  id: string;
  number: string;
  clientName: string | null;
  personalClientId: string;
  issueDate: string;
  description: string;
  amount: number;
  status: string;
  paidAt: string | null;
  /** Conto PERSONALE di accredito; null solo sulle fatture create prima di questo campo. */
  toAccountId: string | null;
  taxPercent: number | null;
  notes: string | null;
}

function dateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

/** Cluster azioni (incassa/riapri/annulla/modifica/elimina), condiviso tra riga desktop e card mobile. */
function InvoiceActions({
  invoice,
  clients,
  defaultDate,
  accounts,
  defaultAccountId,
  editOpen,
  onEditOpenChange,
}: {
  invoice: PersonalInvoiceView;
  clients: { id: string; name: string }[];
  defaultDate: string;
  accounts: { id: string; name: string }[];
  defaultAccountId: string;
  editOpen: boolean;
  onEditOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-end gap-1">
      {invoice.status === "issued" || invoice.status === "paid" ? (
        <MarkPaidDialog invoice={invoice} defaultDate={defaultDate} />
      ) : null}
      {invoice.status === "paid" ? (
        <StatusButton
          invoice={invoice}
          status="issued"
          label="Riporta a emessa"
          icon={<RotateCcw />}
        />
      ) : null}
      {invoice.status === "cancelled" ? (
        <StatusButton
          invoice={invoice}
          status="issued"
          label="Ripristina"
          icon={<RotateCcw />}
        />
      ) : (
        <StatusButton
          invoice={invoice}
          status="cancelled"
          label="Annulla fattura"
          icon={<XCircle />}
        />
      )}
      <EditInvoiceDialog
        invoice={invoice}
        clients={clients}
        accounts={accounts}
        defaultAccountId={defaultAccountId}
        open={editOpen}
        onOpenChange={onEditOpenChange}
      />
      <ConfirmDeleteButton
        id={invoice.id}
        action={deletePersonalInvoiceAction}
        title={`Eliminare la fattura ${invoice.number}?`}
        description="La fattura verrà rimossa dalla tua finanza personale (soft delete). Il numero resterà comunque riservato."
        success="Fattura eliminata"
        iconOnly
        label="Elimina"
      />
    </div>
  );
}

/** Riga della tabella fatture personali (desktop). */
export function InvoiceRow({
  invoice,
  clients,
  defaultDate,
  accounts,
  defaultAccountId,
}: {
  invoice: PersonalInvoiceView;
  clients: { id: string; name: string }[];
  defaultDate: string;
  accounts: { id: string; name: string }[];
  defaultAccountId: string;
}) {
  const [editOpen, setEditOpen] = useState(false);
  return (
    <TableRow
      className="cursor-pointer hover:bg-muted/40"
      onClick={(e) => isRowOpenClick(e) && setEditOpen(true)}
    >
      <TableCell className="font-medium tabular-nums">{invoice.number}</TableCell>
      <TableCell>{formatRome(new Date(invoice.issueDate), { day: "2-digit", month: "short", year: "numeric" })}</TableCell>
      <TableCell className="max-w-[160px] truncate">{invoice.clientName ?? "—"}</TableCell>
      <TableCell className="hidden max-w-[240px] truncate md:table-cell">
        {invoice.description}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatMoney(invoice.amount)}
      </TableCell>
      <TableCell>
        <StatusBadge kind="invoice" value={invoice.status} />
        {invoice.status === "paid" && invoice.paidAt ? (
          <span className="ml-1.5 text-xs text-muted-foreground">
            {formatRome(new Date(invoice.paidAt), { day: "2-digit", month: "short" })}
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        <InvoiceActions
          invoice={invoice}
          clients={clients}
          defaultDate={defaultDate}
          accounts={accounts}
          defaultAccountId={defaultAccountId}
          editOpen={editOpen}
          onEditOpenChange={setEditOpen}
        />
      </TableCell>
    </TableRow>
  );
}

/** Variante mobile: card compatta con le stesse azioni della riga desktop. */
export function InvoiceMobileCard({
  invoice,
  clients,
  defaultDate,
  accounts,
  defaultAccountId,
}: {
  invoice: PersonalInvoiceView;
  clients: { id: string; name: string }[];
  defaultDate: string;
  accounts: { id: string; name: string }[];
  defaultAccountId: string;
}) {
  const [editOpen, setEditOpen] = useState(false);
  return (
    <div
      className="cursor-pointer space-y-1.5 rounded-md border p-3 transition-colors hover:border-foreground/20 hover:bg-muted/50"
      onClick={(e) => isRowOpenClick(e) && setEditOpen(true)}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            <span className="tabular-nums">{invoice.number}</span>
            <span className="text-muted-foreground"> · </span>
            {invoice.clientName ?? "—"}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {invoice.description}
          </p>
        </div>
        <span className="shrink-0 text-sm font-semibold tabular-nums">
          {formatMoney(invoice.amount)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-muted-foreground">
          <StatusBadge kind="invoice" value={invoice.status} />
          {/* Una sola data: incasso se pagata, emissione altrimenti. */}
          <span className="whitespace-nowrap">
            {formatRome(
              new Date(
                invoice.status === "paid" && invoice.paidAt
                  ? invoice.paidAt
                  : invoice.issueDate,
              ),
              { day: "2-digit", month: "short" },
            )}
          </span>
        </div>
        <div className="shrink-0">
          <InvoiceActions
            invoice={invoice}
            clients={clients}
            defaultDate={defaultDate}
            accounts={accounts}
            defaultAccountId={defaultAccountId}
            editOpen={editOpen}
            onEditOpenChange={setEditOpen}
          />
        </div>
      </div>
    </div>
  );
}

/** Bottone di cambio stato immediato (senza dati aggiuntivi). */
function StatusButton({
  invoice,
  status,
  label,
  icon,
}: {
  invoice: PersonalInvoiceView;
  status: string;
  label: string;
  icon: React.ReactNode;
}) {
  const [state, action, pending] = useFormAction(
    setPersonalInvoiceStatusAction,
    {} as PfState,
  );
  useActionToast(state);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={invoice.id} />
      <input type="hidden" name="status" value={status} />
      <Button
        type="submit"
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        aria-label={label}
        title={label}
        className="text-muted-foreground hover:text-foreground"
      >
        {icon}
      </Button>
    </form>
  );
}

/**
 * "Segna incassata" (issued) o "Cambia data incasso" (paid): piccola dialog con
 * la data di incasso (default oggi, o la data attuale se già incassata).
 */
function MarkPaidDialog({
  invoice,
  defaultDate,
}: {
  invoice: PersonalInvoiceView;
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useFormAction(
    setPersonalInvoiceStatusAction,
    {} as PfState,
  );
  useActionToast(state);
  useActionSuccess(state, () => setOpen(false));

  const formId = `personal-invoice-mark-paid-${invoice.id}`;
  const changing = invoice.status === "paid";
  const label = changing ? "Cambia data incasso" : "Segna incassata";

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        className={changing ? "text-muted-foreground hover:text-foreground" : TONE_FG_CLASS.success}
        onClick={() => setOpen(true)}
      >
        {changing ? <CalendarClock /> : <CheckCircle2 />}
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={`Incasso di ${invoice.number}`}
        className="sm:max-w-xs"
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel={changing ? "Salva data" : "Conferma incasso"}
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={invoice.id} />
          <input type="hidden" name="status" value="paid" />
          <div className="space-y-2">
            <Label htmlFor={`paid-at-${invoice.id}`}>Data incasso</Label>
            <Input
              id={`paid-at-${invoice.id}`}
              name="paidAt"
              type="date"
              defaultValue={changing ? dateInput(invoice.paidAt) : defaultDate}
              required
            />
            {changing ? (
              <p className="text-xs text-muted-foreground">
                I movimenti dell&apos;incasso vengono stornati e ricreati con la nuova data.
              </p>
            ) : null}
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}

function EditInvoiceDialog({
  invoice,
  clients,
  accounts,
  defaultAccountId,
  open,
  onOpenChange: setOpen,
}: {
  invoice: PersonalInvoiceView;
  clients: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  defaultAccountId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, action, pending] = useFormAction(
    updatePersonalInvoiceAction,
    {} as PfState,
  );
  useActionToast(state);
  useActionSuccess(state, () => setOpen(false));

  const [amount, setAmount] = useState(String(invoice.amount));
  const [toAccountId, setToAccountId] = useState(invoice.toAccountId ?? defaultAccountId);
  const [taxPercent, setTaxPercent] = useState(
    invoice.taxPercent != null ? String(invoice.taxPercent) : "",
  );
  // Conto e percentuale fissano i movimenti dell'incasso: non più
  // modificabili una volta incassata (stessa regola del service).
  const locked = invoice.status === "paid";

  const formId = `personal-invoice-edit-${invoice.id}`;

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Modifica"
        title="Modifica"
        className="text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        <Pencil />
      </Button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        title={`Modifica fattura ${invoice.number}`}
        footer={
          <ModalFormFooter
            formId={formId}
            submitLabel="Salva"
            pending={pending}
            onCancel={() => setOpen(false)}
            error={state.error}
          />
        }
      >
        <form id={formId} action={action} className="space-y-4">
          <input type="hidden" name="id" value={invoice.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`edit-number-${invoice.id}`}>Numero</Label>
              <Input
                id={`edit-number-${invoice.id}`}
                name="number"
                defaultValue={invoice.number}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`edit-date-${invoice.id}`}>Data emissione</Label>
              <Input
                id={`edit-date-${invoice.id}`}
                name="issueDate"
                type="date"
                defaultValue={dateInput(invoice.issueDate)}
                required
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Cliente</Label>
              <Select name="personalClientId" defaultValue={invoice.personalClientId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`edit-desc-${invoice.id}`}>Descrizione</Label>
              <Input
                id={`edit-desc-${invoice.id}`}
                name="description"
                defaultValue={invoice.description}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`edit-amount-${invoice.id}`}>Importo (€)</Label>
              <Input
                id={`edit-amount-${invoice.id}`}
                name="amount"
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
            {locked ? (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Conto e percentuale tasse non sono più modificabili: la fattura è stata incassata.
              </p>
            ) : (
              <AccountTaxFields
                idPrefix={`edit-${invoice.id}`}
                accounts={accounts}
                toAccountId={toAccountId}
                onToAccountIdChange={setToAccountId}
                taxPercent={taxPercent}
                onTaxPercentChange={setTaxPercent}
                amount={Number(amount) || 0}
              />
            )}
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor={`edit-notes-${invoice.id}`}>Note</Label>
              <Textarea
                id={`edit-notes-${invoice.id}`}
                name="notes"
                rows={2}
                defaultValue={invoice.notes ?? ""}
              />
            </div>
          </div>
        </form>
      </ResponsiveModal>
    </>
  );
}
