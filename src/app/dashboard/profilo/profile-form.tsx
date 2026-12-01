"use client";

import type { ReactNode } from "react";
import { useTheme } from "next-themes";
import { useFormAction } from "@/app/dashboard/_components/use-form-action";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { InvoicingMode, Theme } from "@/generated/prisma/client";
import type { UserProfileData } from "@/modules/users/user.types";
import { useActionToast } from "../_components/use-action-toast";
import { updateProfileAction, type ProfileState } from "./actions";

const initialState: ProfileState = {};

/** Selettore tema: applica subito via next-themes e invia il valore alla Server Action. */
function ThemeField({
  defaultValue,
  appDefault,
}: {
  defaultValue: Theme | null;
  appDefault: Theme;
}) {
  const { setTheme } = useTheme();
  return (
    <div className="space-y-2">
      <Label htmlFor="preferredTheme">Tema</Label>
      <Select
        name="preferredTheme"
        defaultValue={defaultValue ?? ""}
        onValueChange={(value) => setTheme(value === "" ? appDefault : value)}
      >
        <SelectTrigger id="preferredTheme" className="w-full">
          <SelectValue placeholder="Come il resto del team" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">Come il resto del team</SelectItem>
          <SelectItem value="system">Sistema</SelectItem>
          <SelectItem value="light">Chiaro</SelectItem>
          <SelectItem value="dark">Scuro</SelectItem>
        </SelectContent>
      </Select>
      <Hint>«Come il resto del team» segue il tema scelto nelle impostazioni.</Hint>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function Field({
  name,
  label,
  defaultValue,
  type = "text",
  placeholder,
  hint,
}: {
  name: string;
  label: string;
  defaultValue?: string | number | null;
  type?: string;
  placeholder?: string;
  hint?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type={type} placeholder={placeholder} defaultValue={defaultValue ?? ""} />
      {hint ? <Hint>{hint}</Hint> : null}
    </div>
  );
}

/** Gruppo di campi dentro una card, con il suo titoletto. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{title}</legend>
      {children}
    </fieldset>
  );
}

/**
 * Una card col suo form e il suo «Salva». L'azione scrive solo i campi che il
 * form invia: salvare una sezione non tocca le altre.
 */
function ProfileCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const [state, action, pending] = useFormAction(updateProfileAction, initialState);
  // L'errore è già inline accanto al pulsante: nel toast solo la conferma.
  useActionToast(state, undefined, { errors: false });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <form action={action} className="flex flex-col gap-6">
        <CardContent className="space-y-8">{children}</CardContent>
        <CardFooter className="flex flex-wrap items-center gap-3 border-t">
          <Button type="submit" disabled={pending}>
            {pending ? "Salvataggio…" : "Salva"}
          </Button>
          {state.error ? (
            <span className="text-sm text-destructive" role="alert">
              {state.error}
            </span>
          ) : null}
        </CardFooter>
      </form>
    </Card>
  );
}

type ProfileProps = { profile: UserProfileData | null };

export function AccountForm({ profile }: ProfileProps) {
  return (
    <ProfileCard title="Nome" description="Come ti vede il resto del team.">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="firstName" label="Nome" defaultValue={profile?.firstName} />
        <Field name="lastName" label="Cognome" defaultValue={profile?.lastName} />
        <Field name="displayName" label="Nome commerciale" defaultValue={profile?.displayName} />
      </div>
    </ProfileCard>
  );
}

export function PreferencesForm({ profile, appDefaultTheme }: ProfileProps & { appDefaultTheme: Theme }) {
  return (
    <ProfileCard title="Preferenze" description="Valgono solo per te.">
      <div className="grid gap-4 sm:grid-cols-2">
        <ThemeField defaultValue={profile?.preferredTheme ?? null} appDefault={appDefaultTheme} />
        <div className="space-y-2">
          <Label htmlFor="defaultDashboard">Dashboard iniziale</Label>
          <Select name="defaultDashboard" defaultValue={profile?.defaultDashboard ?? "data"}>
            <SelectTrigger id="defaultDashboard" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tasks">Task — il mio lavoro</SelectItem>
              <SelectItem value="data">Dati — numeri e grafici</SelectItem>
            </SelectContent>
          </Select>
          <Hint>Quella che si apre cliccando «Dashboard»; si cambia comunque dalle tab in cima.</Hint>
        </div>
      </div>
    </ProfileCard>
  );
}

export function NotificationsForm({ profile }: ProfileProps) {
  return (
    <ProfileCard title="Discord e Google Calendar" description="Come la board ti raggiunge fuori da qui.">
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          name="discordUserId"
          label="ID Discord"
          placeholder="es. 123456789012345678"
          defaultValue={profile?.discordUserId}
          hint={
            <>
              Serve per menzionarti nelle notifiche. È l&apos;ID numerico, non lo username: su Discord, Impostazioni →
              Avanzate → Modalità sviluppatore, poi tasto destro sul tuo profilo → Copia ID utente.
            </>
          }
        />
        <Field
          name="googleCalendarEmail"
          label="Email Google Calendar"
          type="email"
          placeholder="tuonome@gmail.com"
          defaultValue={profile?.googleCalendarEmail}
          hint="Ti invita come ospite quando qualcuno ti segna come interessato a un evento e lo aggiunge a Google Calendar."
        />
      </div>
    </ProfileCard>
  );
}

/**
 * Dati con cui la persona emette preventivi e fatture. In modalità azienda li
 * gestiscono le impostazioni: qui resta solo il rimando.
 */
export function BillingForm({ profile, invoicingMode }: ProfileProps & { invoicingMode: InvoicingMode }) {
  if (invoicingMode !== "professionista") {
    return (
      <Card>
        <CardContent>
          <p className="text-sm text-muted-foreground" data-testid="profile-billing-note">
            L&apos;azienda fattura come azienda: dati fiscali, indirizzo e numerazione stanno in Impostazioni → Azienda e
            fatturazione.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <ProfileCard
      title="Dati di fatturazione"
      description="L'intestazione del mittente nei PDF di preventivi e fatture."
    >
      <Group title="Dati fiscali">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="vatNumber" label="Partita IVA" defaultValue={profile?.vatNumber} />
          <Field name="taxCode" label="Codice fiscale" defaultValue={profile?.taxCode} />
          <div className="space-y-2">
            <Label htmlFor="taxRegime">Regime fiscale</Label>
            <Select name="taxRegime" defaultValue={profile?.taxRegime ?? "ordinario"}>
              <SelectTrigger id="taxRegime" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="forfettario">Forfettario</SelectItem>
                <SelectItem value="ordinario">Ordinario</SelectItem>
                <SelectItem value="altro">Altro</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Field
            name="contributoPrevidenzialeRate"
            label="Contributo previdenziale %"
            type="number"
            defaultValue={profile?.contributoPrevidenzialeRate}
          />
        </div>
      </Group>

      <Group title="Numerazione fatture">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="invoicePrefix" label="Prefisso" defaultValue={profile?.invoicePrefix} />
          <Field name="invoiceCurrentYear" label="Anno corrente" type="number" defaultValue={profile?.invoiceCurrentYear} />
          <Field
            name="invoiceNextSequence"
            label="Prossimo numero"
            type="number"
            defaultValue={profile?.invoiceNextSequence}
          />
        </div>
      </Group>

      <Group title="Contatti">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="email" label="Email professionale" defaultValue={profile?.email} />
          <Field name="phone" label="Telefono" defaultValue={profile?.phone} />
          <Field name="website" label="Sito web" defaultValue={profile?.website} />
          <Field name="pec" label="PEC" defaultValue={profile?.pec} />
          <Field name="sdi" label="Codice SDI" defaultValue={profile?.sdi} />
        </div>
      </Group>

      <Group title="Indirizzo">
        <div className="grid gap-4 sm:grid-cols-6">
          <div className="sm:col-span-4">
            <Field name="addressLine1" label="Indirizzo" defaultValue={profile?.addressLine1} />
          </div>
          <div className="sm:col-span-2">
            <Field name="addressLine2" label="Indirizzo (2)" defaultValue={profile?.addressLine2} />
          </div>
          <div className="sm:col-span-3">
            <Field name="city" label="Città" defaultValue={profile?.city} />
          </div>
          <Field name="postalCode" label="CAP" defaultValue={profile?.postalCode} />
          <Field name="province" label="Provincia" defaultValue={profile?.province} />
          <Field name="country" label="Paese" defaultValue={profile?.country ?? "IT"} />
        </div>
      </Group>

      <Group title="Banca e logo">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="iban" label="IBAN" defaultValue={profile?.iban} />
          <Field name="bankName" label="Banca" defaultValue={profile?.bankName} />
          <Field name="logoUrl" label="Logo (URL)" defaultValue={profile?.logoUrl} />
        </div>
      </Group>
    </ProfileCard>
  );
}
