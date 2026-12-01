import { PageHeader } from "@/app/dashboard/_components/page-header";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { getPlatformSettings, listPlanOptions } from "@/modules/platform/platform.service";
import { NewOrganizationForm } from "./new-organization-form";

export const dynamic = "force-dynamic";

export default async function NewOrganizationPage() {
  const admin = await requirePlatformAdmin();
  const [plans, settings] = await Promise.all([listPlanOptions(admin), getPlatformSettings(admin)]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Nuova azienda"
        description="Crea l'azienda e invita il suo primo owner: riceve un'email con il link per scegliere la password."
      />
      <NewOrganizationForm
        plans={plans}
        defaultPlanKey={settings?.defaultPlanKey ?? ""}
        trialDays={settings?.trialDays ?? 0}
      />
    </div>
  );
}
