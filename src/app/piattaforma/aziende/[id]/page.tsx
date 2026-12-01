import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, HardDrive, ShieldAlert, Users } from "lucide-react";
import { MetricCard } from "@/app/dashboard/_components/metric-card";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import { SectionLink } from "@/app/dashboard/_components/section-card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatBytes } from "@/lib/format-size";
import { cn } from "@/lib/utils";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { getDeletionPanel } from "@/modules/platform/platform.deletion-panel";
import { getOwnerInvitationPanel } from "@/modules/platform/owner-invitation.service";
import { findOrganizationWithoutSubscription, getOrganizationDetail, listPlanOptions, listTotpMembers } from "@/modules/platform/platform.service";
import { AuditTable } from "../../_components/audit-table";
import { formatDate, formatDateTime, savedStatusLabel, signupSourceLabel, sourceLabel } from "../../_components/labels";
import { PlatformSection } from "../../_components/section";
import { StateBadge } from "../../_components/state-badge";
import { hasFeature } from "@/lib/edition";
import { findActiveGrant } from "@/modules/support/support.service";
import { OrganizationActions, SupportAccessSwitch } from "./organization-actions";
import { OwnerInvitationPanel } from "./owner-invitation-panel";
import { SupportEntry } from "./support-entry";
import { TotpSection } from "./totp-section";

/** Riga etichetta/valore: resta `dt`/`dd`, con l'aspetto di `InfoRow` della dashboard. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-3 py-2 text-sm">
      <dt className="w-36 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 flex-1 break-words tabular-nums", value === "-" && "text-muted-foreground")}>{value}</dd>
    </div>
  );
}

const LIST_CLASS = "divide-y [&>div:first-child]:pt-0 [&>div:last-child]:pb-0";

function BackLink() {
  return (
    <Link href="/piattaforma" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft className="size-4" />
      Tutte le aziende
    </Link>
  );
}

const limitHint = (limit: string | null) => (limit === null ? "nessun limite" : `di ${limit}`);

export default async function PlatformOrganizationPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const [detail, plans] = await Promise.all([getOrganizationDetail(admin, id), listPlanOptions(admin)]);
  if (!detail) {
    const senzaAbbonamento = await findOrganizationWithoutSubscription(admin, id);
    if (!senzaAbbonamento) notFound();
    return (
      <div className="space-y-4">
        <BackLink />
        <PageHeader title={senzaAbbonamento.name} />
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>Scheda non disponibile</AlertTitle>
          <AlertDescription>
            {"Questa azienda non ha un abbonamento, quindi la scheda non si può mostrare. Va creato l'abbonamento nel database prima di poterla gestire da qui."}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  const { organization: o, subscription: s } = detail;
  const ownerPanel = await getOwnerInvitationPanel(admin, o.id);
  // "Entra in sola lettura" solo con l'interruttore acceso e un consenso vivo dell'owner.
  // `findActiveGrant` da' null anche con l'interruttore spento.
  const supportAvailable = hasFeature("supportAccess");
  const supportGrant = supportAvailable && s.supportAccessEnabled ? await findActiveGrant(o.id) : null;

  const deletion = await getDeletionPanel(admin, o.id);

  // Membri con il codice a due passaggi attivo.
  const totpMembers = await listTotpMembers(admin, o.id);

  return (
    <div className="space-y-4">
      <BackLink />
      <PageHeader
        title={o.name}
        meta={
          <span className="inline-flex items-center gap-2">
            <StateBadge state={o.state} />
            <Badge variant="outline">Fascia {o.planName}</Badge>
          </span>
        }
        description={`Creata il ${formatDate(o.createdAt)}, ultimo accesso ${formatDateTime(o.lastLoginAt)}`}
      />

      <div className="grid grid-cols-2 gap-3">
        <MetricCard
          compactOnMobile
          icon={Users}
          label="Utenti attivi"
          value={String(o.users)}
          hint={limitHint(detail.usersLimit === null ? null : String(detail.usersLimit))}
        />
        <MetricCard
          compactOnMobile
          icon={HardDrive}
          label="Spazio"
          value={formatBytes(o.storageUsedBytes)}
          hint={limitHint(o.storageLimitBytes === null ? null : formatBytes(o.storageLimitBytes))}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <PlatformSection title="Azienda">
          <dl className={LIST_CLASS}>
            <Field label="Owner" value={o.ownerName ?? "-"} />
            <Field label="Email dell'owner" value={o.ownerEmail ?? "-"} />
            <Field label="Nata da" value={signupSourceLabel(o.signupSource)} />
            <Field label="Creata il" value={formatDate(o.createdAt)} />
            <Field label="Ultimo accesso" value={formatDateTime(o.lastLoginAt)} />
          </dl>
        </PlatformSection>

        <PlatformSection title="Abbonamento">
          <dl className={LIST_CLASS}>
            <Field label="Fascia" value={o.planName} />
            <Field label="Stato salvato" value={savedStatusLabel(s.status)} />
            <Field label="Origine" value={sourceLabel(s.source)} />
            <Field label="Fine della prova" value={formatDate(o.trialEndsAt)} />
            <Field label="Fine del periodo" value={formatDate(s.currentPeriodEndsAt)} />
            <Field label="Bloccata dal" value={formatDate(s.lockedSince)} />
            <Field label="Moduli oltre la fascia" value={s.modulesOverride.length ? s.modulesOverride.map((m) => (m === "*" ? "Tutti" : m)).join(", ") : "-"} />
            <Field label="Nota" value={s.note ?? "-"} />
          </dl>
        </PlatformSection>
      </div>

      {ownerPanel && (
        <PlatformSection title="Invito dell'owner">
          <OwnerInvitationPanel
            organizationId={o.id}
            hasActiveOwner={ownerPanel.hasActiveOwner}
            invitations={ownerPanel.invitations.map((i) => ({
              id: i.id,
              email: i.email,
              name: i.name,
              expiresAt: formatDateTime(i.expiresAt),
              expired: i.expired,
              emailSent: i.emailSentAt !== null,
              emailError: i.emailError,
            }))}
          />
        </PlatformSection>
      )}

      {supportAvailable && (
        <PlatformSection title="Accesso del supporto">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {!s.supportAccessEnabled ? (
              <p className="text-sm text-muted-foreground">Accesso del supporto spento per questa azienda</p>
            ) : supportGrant ? (
              <SupportEntry organizationId={o.id} until={formatDateTime(supportGrant.expiresAt)} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Acceso, ma l&apos;owner non ha dato il consenso (o è scaduto).
              </p>
            )}
            <SupportAccessSwitch organizationId={o.id} supportAccessEnabled={s.supportAccessEnabled} />
          </div>
        </PlatformSection>
      )}

      <PlatformSection
        title="Codice a due passaggi"
        description="Membri che lo hanno attivo. Azzeralo solo se hanno perso telefono e codici di recupero."
      >
        <TotpSection
          organizationId={o.id}
          members={totpMembers.map((t) => ({
            userId: t.userId,
            name: t.name,
            email: t.email,
            since: formatDate(t.since),
            isPlatformAdmin: t.isPlatformAdmin,
          }))}
        />
      </PlatformSection>

      <PlatformSection title="Azioni">
        <OrganizationActions
          organizationId={o.id}
          organizationName={o.name}
          status={s.status}
          planKey={o.planKey}
          plans={plans}
          note={s.note}
          storageLimitBytesOverride={s.storageLimitBytesOverride}
          userLimitOverride={s.userLimitOverride}
          modulesOverride={s.modulesOverride}
          deletion={deletion}
          withoutOwner={ownerPanel ? !ownerPanel.hasActiveOwner && !ownerPanel.invitations.some((i) => !i.expired) : false}
        />
      </PlatformSection>

      <PlatformSection
        title="Ultime operazioni"
        action={<SectionLink href="/piattaforma/registro" label="Tutto il registro" />}
        contentClassName="px-0"
      >
        <AuditTable rows={detail.audit} withOrganization={false} />
      </PlatformSection>
    </div>
  );
}
