import { ShieldAlert, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { TONE_TEXT_CLASS } from "@/lib/status-badge";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { countUnusedRecoveryCodes, findTotp } from "@/modules/totp/totp.repository";
import { PlatformSection } from "../_components/section";
import { RegenerateForm } from "./regenerate-form";

export const metadata = { title: "Sicurezza - Pannello della piattaforma", robots: { index: false } };

export default async function SecurityPage() {
  const admin = await requirePlatformAdmin();
  const [totp, remaining] = await Promise.all([findTotp(admin.id), countUnusedRecoveryCodes(admin.id)]);

  return (
    <div className="space-y-4">
      <PageHeader title="Sicurezza" description="Il secondo fattore del tuo account di amministratore." />

      <PlatformSection title="Secondo fattore">
        <div className="flex items-center gap-2 text-sm">
          {totp?.confirmedAt ? (
            <ShieldCheck className={`size-4 shrink-0 ${TONE_TEXT_CLASS.success}`} aria-hidden />
          ) : (
            <ShieldAlert className={`size-4 shrink-0 ${TONE_TEXT_CLASS.warning}`} aria-hidden />
          )}
          <p>
            {totp?.confirmedAt ? `Attivo dal ${totp.confirmedAt.toLocaleDateString("it-IT")}.` : "Non attivo."} Codici di
            recupero non usati: {remaining}.
          </p>
        </div>
      </PlatformSection>

      <PlatformSection title="Codici di recupero">
        <RegenerateForm />
      </PlatformSection>

      <p className="text-xs text-muted-foreground">
        Se un amministratore perde telefono e codici, lo azzera un altro amministratore dal server con{" "}
        <code className="rounded bg-muted px-1 py-0.5 font-mono">pnpm platform:admin reset-totp &lt;email&gt;</code>{" "}
        (vedi docs/DEPLOYMENT.md).
      </p>
    </div>
  );
}
