"use client";

import { useState } from "react";
import { Pencil, Wallet } from "lucide-react";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { useActionToast } from "@/app/dashboard/_components/use-action-toast";
import { useActionSuccess } from "@/app/dashboard/_components/use-action-success";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoney } from "@/lib/money";
import { updatePersonalAccountsAction, type PfState } from "./actions";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

const NONE = "__none__";

export interface AccountOption {
  id: string;
  name: string;
  ownerUserId: string | null;
}

export interface ChosenAccount {
  id: string;
  name: string;
  balance: number | null;
}

/**
 * Card "I tuoi conti": i 2 conti personali (creati in automatico dal service)
 * sono solo in visualizzazione; l'Aziendale (conto + conto tasse) è nascosto a
 * chi non ha accesso ai soldi (`hasMoneyAccess`) e solo lì c'è la matita per
 * cambiare la scelta. In modalità azienda (`companyIncomeEnabled` falso) le
 * fatture non sono della persona: l'Aziendale sparisce, e con lui la matita
 * (non resta niente da cambiare).
 */
export function AccountsCard({
  pickable,
  personalMain,
  personalTax,
  companyMain,
  companyTax,
  hasMoneyAccess,
  companyIncomeEnabled,
}: {
  pickable: AccountOption[];
  personalMain: ChosenAccount | null;
  personalTax: ChosenAccount | null;
  companyMain: ChosenAccount | null;
  companyTax: ChosenAccount | null;
  hasMoneyAccess: boolean;
  companyIncomeEnabled: boolean;
}) {
  const showCompany = hasMoneyAccess && companyIncomeEnabled;
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useFormAction(
    updatePersonalAccountsAction,
    {} as PfState,
  );
  useActionToast(state);
  useActionSuccess(state, () => setEditing(false));

  const companyOptions = pickable.filter((a) => a.ownerUserId === null);

  if (!editing || !showCompany) {
    return (
      <Card className="py-0">
        <CardContent className="space-y-3 py-3 sm:py-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-muted-foreground">I tuoi conti</p>
            {showCompany ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Cambia conti aziendali"
                title="Cambia conti aziendali"
                onClick={() => setEditing(true)}
                className="text-muted-foreground hover:text-foreground"
              >
                <Pencil />
              </Button>
            ) : null}
          </div>
          <div className={showCompany ? "grid gap-4 sm:grid-cols-2" : undefined}>
            <div>
              <p className="mb-1.5 text-xs text-muted-foreground">Personale</p>
              <div className="grid grid-cols-2 gap-3 sm:gap-6">
                <AccountSummary label="Conto" account={personalMain} />
                <AccountSummary label="Conto tasse" account={personalTax} />
              </div>
            </div>
            {showCompany ? (
              <div>
                <p className="mb-1.5 text-xs text-muted-foreground">Aziendale</p>
                <div className="grid grid-cols-2 gap-3 sm:gap-6">
                  <AccountSummary label="Conto" account={companyMain} />
                  <AccountSummary label="Conto tasse" account={companyTax} />
                </div>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="space-y-4 py-4">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-muted-foreground" />
          <p className="text-sm font-medium">Cambia i conti aziendali</p>
        </div>
        <form action={action} className="space-y-4">
          <AccountGroup
            title="Aziendale"
            options={companyOptions}
            mainField={{
              name: "companyMainAccountId",
              defaultValue: companyMain?.id,
              hint: "Dove incassi come azienda",
            }}
            taxField={{
              name: "companyTaxAccountId",
              defaultValue: companyTax?.id,
              hint: "Conto tasse aziendale",
            }}
          />
          {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Annulla
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              Salva conti
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function AccountGroup({
  title,
  options,
  mainField,
  taxField,
}: {
  title: string;
  options: AccountOption[];
  mainField: { name: string; defaultValue?: string; hint: string };
  taxField: { name: string; defaultValue?: string; hint: string };
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <AccountSelect
          name={mainField.name}
          label="Conto"
          hint={mainField.hint}
          pickable={options}
          defaultValue={mainField.defaultValue}
        />
        <AccountSelect
          name={taxField.name}
          label="Conto tasse"
          hint={taxField.hint}
          pickable={options}
          defaultValue={taxField.defaultValue}
        />
      </div>
    </div>
  );
}

function AccountSummary({
  label,
  account,
}: {
  label: string;
  account: ChosenAccount | null;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      {account ? (
        <>
          <p className="truncate text-sm font-medium">{account.name}</p>
          <p
            className={
              account.balance === null
                ? "text-sm font-semibold tabular-nums text-muted-foreground"
                : account.balance >= 0
                  ? cn("text-sm font-semibold tabular-nums", TONE_FG_CLASS.success)
                  : "text-sm font-semibold tabular-nums text-destructive"
            }
          >
            {account.balance === null ? "—" : formatMoney(account.balance)}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Non impostato</p>
      )}
    </div>
  );
}

function AccountSelect({
  name,
  label,
  hint,
  pickable,
  defaultValue,
}: {
  name: string;
  label: string;
  hint: string;
  pickable: AccountOption[];
  defaultValue?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`pf-${name}`}>{label}</Label>
      <Select name={name} defaultValue={defaultValue ?? NONE}>
        <SelectTrigger id={`pf-${name}`} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Nessuno</SelectItem>
          {pickable.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
