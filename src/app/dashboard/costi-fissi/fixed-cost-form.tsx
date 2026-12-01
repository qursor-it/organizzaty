"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { statusOptions } from "@/lib/status-badge";
import { useActionToast } from "../_components/use-action-toast";
import { createFixedCostAction, type FixedCostState } from "./actions";

const initialState: FixedCostState = {};
const FREQUENCIES = statusOptions("frequency");

export function FixedCostForm({
  accounts,
}: {
  accounts: { id: string; name: string }[];
}) {
  const [state, action, pending] = useFormAction(
    createFixedCostAction,
    initialState,
  );
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-3">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="name">Nome</Label>
        <Input id="name" name="name" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="amount">Importo €</Label>
        <Input id="amount" name="amount" type="number" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="frequency">Frequenza</Label>
        <Select
          name="frequency"
          defaultValue="monthly"
        >
          <SelectTrigger id="frequency" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FREQUENCIES.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="supplierName">Fornitore</Label>
        <Input id="supplierName" name="supplierName" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="startDate">Inizio</Label>
        <Input id="startDate" name="startDate" type="date" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="endDate">Fine</Label>
        <Input id="endDate" name="endDate" type="date" />
      </div>
      <div className="space-y-2 sm:col-span-3">
        <Label htmlFor="paidFromAccountId">Pagata dal conto</Label>
        <Select name="paidFromAccountId" defaultValue="">
          <SelectTrigger id="paidFromAccountId" className="w-full">
            <SelectValue placeholder="Nessuno" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">Nessuno</SelectItem>
            {accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          Obbligatorio se la spesa diventa automatica: le scadenze nascono già pagate da questo conto.
        </p>
      </div>
      <label
        htmlFor="autoCreateExpense"
        className="sm:col-span-3 flex items-center gap-3 rounded-md border p-3 text-sm"
      >
        <input
          id="autoCreateExpense"
          name="autoCreateExpense"
          type="checkbox"
          className="size-4"
        />
        <span className="font-medium">Diventa automaticamente una spesa</span>
      </label>
      <div className="sm:col-span-3 flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "…" : "Aggiungi costo fisso"}
        </Button>
        {state.error ? (
          <span className="text-sm text-destructive">{state.error}</span>
        ) : null}
      </div>
    </form>
  );
}
