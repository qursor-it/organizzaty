import { PageHeader } from "@/app/dashboard/_components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { getDeletionPreview, getPlatformSettings, getRegistrationActivity, getRegistrationPanel, listPlans } from "@/modules/platform/platform.service";
import { DeletionSettingsSection } from "./deletion-forms";
import { ImportSwitchCard } from "./import-forms";
import { PlanForm, SettingsForm } from "./plan-forms";
import { RegistrationActivityCard, RegistrationSection } from "./registration-forms";

export const dynamic = "force-dynamic";

export default async function PlatformPlansPage() {
  const admin = await requirePlatformAdmin();
  const [plans, settings, registration, activity, preview] = await Promise.all([
    listPlans(admin),
    getPlatformSettings(admin),
    getRegistrationPanel(admin),
    getRegistrationActivity(admin),
    getDeletionPreview(admin),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fasce e impostazioni"
        description="Le modifiche valgono per tutti i clienti subito e finiscono nel registro. Ogni salvataggio chiede il motivo."
      />

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Fasce</h2>
        <div className="space-y-4">
          {plans.map((plan) => (
            <PlanForm key={plan.id} plan={plan} />
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Impostazioni</h2>
        {settings ? (
          <SettingsForm settings={settings} plans={plans.map((p) => ({ key: p.key, name: p.name }))} />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>Riga PlatformSettings mancante.</AlertDescription>
          </Alert>
        )}
      </section>

      {settings ? (
        <section className="space-y-4">
          <h2 className="text-base font-semibold">Cancellazioni</h2>
          <DeletionSettingsSection settings={settings} preview={preview} />
        </section>
      ) : null}

      {settings ? (
        <section className="space-y-4">
          <h2 className="text-base font-semibold">Importazione</h2>
          <ImportSwitchCard enabled={settings.importEnabled} />
        </section>
      ) : null}

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Registrazione</h2>
        <RegistrationActivityCard activity={activity} dailyCap={registration.state.dailyCap} />
        <RegistrationSection panel={registration} />
      </section>
    </div>
  );
}
