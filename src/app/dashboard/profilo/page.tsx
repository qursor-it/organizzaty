import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Bell, KeyRound, Receipt, ShieldCheck, SlidersHorizontal, UserRound } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { formatRome } from "@/lib/datetime";
import { getProfile } from "@/modules/users/user.service";
import { getSettings } from "@/modules/settings/settings.service";
import { listTokens } from "@/modules/api-tokens/apitoken.service";
import { getTotpStatus } from "@/modules/totp/totp.service";
import { logoutAction } from "./actions";
import { ApiTokens } from "./api-tokens";
import { BrowserNotificationsCard } from "./browser-notifications-card";
import { LeaveOrganizationCard } from "./leave-organization-card";
import { leaveOrganizationCardProps } from "./leave-organization-props";
import { AccountForm, BillingForm, NotificationsForm, PreferencesForm } from "./profile-form";
import { SignatureCard } from "./signature-card";
import { TotpCard } from "./totp-card";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import {
  SettingsLayout,
  SettingsSection,
  type SettingsNavGroup,
} from "@/app/dashboard/_components/settings-layout";
import { statusLabel } from "@/lib/status-badge";

export default async function ProfiloPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  // La card esiste solo nel cloud e solo per la persona collegata: mai nella sessione di supporto (l'attore
  // sintetico porta l'id dell'amministratore), mai con un token o il connettore.
  const showTotp = actor.via === "ui" && !actor.isServiceAccount;

  // Query indipendenti in parallelo (getSettings è cacheata col layout).
  const [profile, settings, tokens, totp, leaveCard] = await Promise.all([
    getProfile(actor, actor.id),
    getSettings(),
    listTokens(actor),
    showTotp ? getTotpStatus(actor.id) : Promise.resolve(null),
    leaveOrganizationCardProps(actor, "/dashboard/profilo#lascia-azienda"),
  ]);

  const groups: SettingsNavGroup[] = [
    {
      items: [
        { id: "account", label: "Account", icon: <UserRound /> },
        { id: "preferenze", label: "Preferenze", icon: <SlidersHorizontal /> },
        { id: "notifiche", label: "Notifiche", icon: <Bell /> },
        { id: "fatturazione", label: "Fatturazione e firma", icon: <Receipt /> },
        ...(totp ? [{ id: "sicurezza", label: "Sicurezza", icon: <ShieldCheck /> }] : []),
        { id: "token", label: "Token e connettore", icon: <KeyRound /> },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profilo"
        description={`${actor.name} · ${actor.email} · ${statusLabel("role", actor.role)}`}
        actions={
          <form action={logoutAction}>
            <Button type="submit" variant="outline">
              Esci
            </Button>
          </form>
        }
      />

      <SettingsLayout groups={groups} label="Sezioni del profilo">
        <SettingsSection id="account" title="Account">
          <AccountForm profile={profile} />
          {leaveCard ? <LeaveOrganizationCard {...leaveCard} /> : null}
        </SettingsSection>

        <SettingsSection id="preferenze" title="Preferenze">
          <PreferencesForm profile={profile} appDefaultTheme={settings.defaultTheme} />
        </SettingsSection>

        <SettingsSection id="notifiche" title="Notifiche">
          <NotificationsForm profile={profile} />
          <BrowserNotificationsCard />
        </SettingsSection>

        <SettingsSection
          id="fatturazione"
          title="Fatturazione e firma"
          description="Cosa compare a tuo nome su preventivi e fatture."
        >
          <BillingForm profile={profile} invoicingMode={settings.invoicingMode} />
          <SignatureCard signatureUrl={profile?.signatureStorageKey ? profile.signatureUrl : null} />
        </SettingsSection>

        {totp ? (
          <SettingsSection id="sicurezza" title="Sicurezza">
            <TotpCard
              enabled={totp.enabled}
              since={totp.since ? formatRome(totp.since, { day: "2-digit", month: "2-digit", year: "numeric" }) : null}
              unusedRecoveryCodes={totp.unusedRecoveryCodes}
              mandatory={totp.mandatory}
            />
          </SettingsSection>
        ) : null}

        <SettingsSection
          id="token"
          title="Token e connettore"
          description="Accesso programmatico alla board e collegamento di Claude col tuo account."
        >
          <Card>
            <CardHeader>
              <CardTitle>Token API</CardTitle>
              <CardDescription>
                Un token vale con i permessi del tuo ruolo (Authorization: Bearer hub_…).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ApiTokens tokens={tokens} />
            </CardContent>
          </Card>
        </SettingsSection>
      </SettingsLayout>
    </div>
  );
}
