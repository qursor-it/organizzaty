"use client";

import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AppSettingsData } from "@/modules/settings/settings.types";
import { useActionToast } from "../_components/use-action-toast";
import { updateCompanyIdentityAction, type SettingsState } from "./actions";

const initialState: SettingsState = {};

function Field({ name, label, defaultValue, type = "text" }: { name: string; label: string; defaultValue?: string | number | null; type?: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type={type} defaultValue={defaultValue ?? ""} />
    </div>
  );
}

/**
 * Identità fiscale dell'azienda: la usano le fatture in modalità "Fattura
 * l'azienda". Si compila anche prima di cambiare modalità (il cambio richiede
 * ragione sociale e partita IVA). Email, telefono e sito sono quelli del brand.
 */
export function CompanyIdentityCard({
  settings,
  accounts,
  canEdit,
}: {
  settings: AppSettingsData;
  accounts: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const [state, action, pending] = useFormAction(updateCompanyIdentityAction, initialState);
  useActionToast(state, undefined, { errors: false });

  return (
    <Card data-testid="company-identity-card">
      <CardHeader>
        <CardTitle>Dati dell&apos;azienda</CardTitle>
        <CardDescription>
          Intestazione fiscale delle fatture quando fatturi come azienda. Email, telefono e sito sono quelli del brand.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-6">
          <fieldset className="space-y-6" disabled={!canEdit || pending}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field name="companyLegalName" label="Ragione sociale" defaultValue={settings.companyLegalName} />
              <Field name="companyVatNumber" label="Partita IVA" defaultValue={settings.companyVatNumber} />
              <Field name="companyTaxCode" label="Codice fiscale" defaultValue={settings.companyTaxCode} />
              <div className="space-y-2">
                <Label htmlFor="companyTaxRegime">Regime fiscale</Label>
                <Select name="companyTaxRegime" defaultValue={settings.companyTaxRegime}>
                  <SelectTrigger id="companyTaxRegime" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ordinario">Ordinario</SelectItem>
                    <SelectItem value="forfettario">Forfettario</SelectItem>
                    <SelectItem value="altro">Altro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Field
                name="companyContributoPrevidenzialeRate"
                label="Rivalsa previdenziale (%)"
                type="number"
                defaultValue={settings.companyContributoPrevidenzialeRate}
              />
              <Field name="companySdi" label="Codice SDI" defaultValue={settings.companySdi} />
              <Field name="companyPec" label="PEC" defaultValue={settings.companyPec} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field name="companyAddressLine1" label="Indirizzo" defaultValue={settings.companyAddressLine1} />
              <Field name="companyAddressLine2" label="Indirizzo (seconda riga)" defaultValue={settings.companyAddressLine2} />
              <Field name="companyCity" label="Città" defaultValue={settings.companyCity} />
              <Field name="companyPostalCode" label="CAP" defaultValue={settings.companyPostalCode} />
              <Field name="companyProvince" label="Provincia" defaultValue={settings.companyProvince} />
              <Field name="companyCountry" label="Paese (2 lettere)" defaultValue={settings.companyCountry} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field name="companyIban" label="IBAN" defaultValue={settings.companyIban} />
              <Field name="companyBankName" label="Banca" defaultValue={settings.companyBankName} />
              {/* Conto di incasso: campo vuoto se chi guarda non vede i conti (lista vuota). */}
              <div className="space-y-2">
                <Label htmlFor="companyDefaultMoneyAccountId">Conto di incasso predefinito</Label>
                <Select name="companyDefaultMoneyAccountId" defaultValue={settings.companyDefaultMoneyAccountId ?? "none"}>
                  <SelectTrigger id="companyDefaultMoneyAccountId" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* "none" e non "": un SelectItem non ammette il valore vuoto; l'azione lo traduce in "azzera". */}
                    <SelectItem value="none">Nessuno</SelectItem>
                    {accounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </fieldset>
          {canEdit ? (
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending}>
                {pending ? "Salvataggio…" : "Salva dati dell'azienda"}
              </Button>
              {state.error ? (
                <span className="text-sm text-destructive" role="alert">
                  {state.error}
                </span>
              ) : null}
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
