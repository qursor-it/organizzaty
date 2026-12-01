import { notFound, redirect } from "next/navigation";
import {
  Blocks,
  Building2,
  ClipboardList,
  CreditCard,
  FileText,
  Bell,
  Plug,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import { appUrl } from "@/lib/app-url";
import { getCurrentUser } from "@/lib/auth";
import { currentOrganizationId } from "@/lib/organization-context";
import { serviceAccountEmailFor } from "@/lib/service-account";
import { hasFeature } from "@/lib/edition";
import { isOwner } from "@/lib/permissions";
import { canExportOrganization } from "@/modules/exports/export.permissions";
import { getLatestExport } from "@/modules/exports/export.service";
import { getImportCardState } from "@/modules/imports/import.service";
import { canChangeInvoicingMode } from "@/modules/invoices/invoice.permissions";
import { getInvoicingState } from "@/modules/invoices/invoicing-mode.service";
import { isMcpEnabled } from "@/modules/mcp/mcp.service";
import { MCP_TOOL_NAMES } from "@/modules/mcp/mcp.tools";
import { listMcpTokens } from "@/modules/api-tokens/apitoken.service";
import { TOKEN_KIND_LEAD_FORM } from "@/lib/auth/api-token";
import { listAccounts } from "@/modules/money/money.service";
import { canManageMoney } from "@/modules/money/money.permissions";
import { canEditSettings, canManageModules } from "@/modules/settings/settings.permissions";
import { ModulesCard } from "./modules-card";
import { getSettings } from "@/modules/settings/settings.service";
import { getPlanUsage } from "@/modules/subscriptions/subscription.usage";
import { canManageSupportAccess, canViewSupportAccess } from "@/modules/support/support.permissions";
import { getSupportAccess, isSupportAccessEnabled, listSupportEntries } from "@/modules/support/support.service";
import { getServiceAccount } from "@/modules/users/user.service";
import { BrandLogoCard } from "./brand-logo-card";
import { CompanyIdentityCard } from "./company-identity-card";
import { InvoicingCard } from "./invoicing-card";
import { OrganizationExportCard } from "./organization-export-card";
import { OrganizationImportCard } from "./organization-import-card";
import {
  AppDefaultsForm,
  BrandSettingsForm,
  ConnectorSettings,
  LeadFormSettings,
  DiscordSettingsForm,
  InvoiceDefaultsForm,
  QuoteSettingsForm,
  TaskSettingsForm,
} from "./settings-form";
import { PlanUsageCard } from "./plan-usage-card";
import { SupportAccessCard } from "./support-access-card";
import { DeleteOrganizationCard } from "./delete-organization-card";
import { deleteOrganizationCardProps } from "./delete-organization-props";
import { PageHeader } from "@/app/dashboard/_components/page-header";
import {
  SettingsLayout,
  SettingsSection,
  type SettingsNavGroup,
} from "@/app/dashboard/_components/settings-layout";

export default async function ImpostazioniPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");
  // Le impostazioni (webhook, chiave AI, storage) sono escluse dalla sessione di supporto.
  if (actor.via === "support") notFound();

  const canEdit = canEditSettings(actor);

  // Indipendenti tra loro: in parallelo. Il service account e i suoi token si
  // leggono solo se si amministrano le impostazioni: è lì che vive la tabella da cui si revoca.
  const [settings, serviceAccount, mcpEnabled] = await Promise.all([
    getSettings(),
    canEdit ? getServiceAccount(actor) : Promise.resolve(null),
    isMcpEnabled(),
  ]);
  // mcpTokens dipende dall'id del service account appena risolto: resta dopo.
  const [mcpTokens, leadFormTokens] = serviceAccount
    ? await Promise.all([
        listMcpTokens(actor, serviceAccount.id),
        listMcpTokens(actor, serviceAccount.id, TOKEN_KIND_LEAD_FORM),
      ])
    : [[], []];

  // Fatturare come azienda: solo per chi può modificare le impostazioni.
  const billingVisible = canEdit;
  const [invoicingState, companyAccounts] = billingVisible
    ? await Promise.all([
        getInvoicingState(actor),
        // I conti li elenca chi gestisce i soldi: gli altri non vedono la scelta del conto di incasso.
        canManageMoney(actor) ? listAccounts(actor) : Promise.resolve([]),
      ])
    : [null, []];

  // Esportare l'azienda: solo l'owner.
  const exportVisible = canExportOrganization(actor);
  const latestExport = exportVisible ? await getLatestExport(actor) : null;

  // Importare un archivio: solo owner, con l'interruttore acceso, azienda vuota (o con un job da chiudere).
  const importCard = await getImportCardState(actor);

  // Piano e consumi: owner e admin.
  const planUsage = canEdit && hasFeature("planLimits") ? await getPlanUsage(actor) : null;

  // Accesso del supporto: owner (attiva e revoca) e admin (vede), solo nel cloud e solo se la piattaforma l'ha acceso per l'azienda.
  const supportVisible = hasFeature("supportAccess") && canViewSupportAccess(actor) && (await isSupportAccessEnabled());
  const [supportGrant, supportEntries] = supportVisible
    ? await Promise.all([getSupportAccess(actor), listSupportEntries(actor)])
    : [null, []];

  // Cancellare l'azienda: solo l'owner, solo nel cloud e solo con l'esecuzione accesa.
  const deleteCard = await deleteOrganizationCardProps(actor, "/dashboard/impostazioni#cancella-azienda");

  const mcp = {
    effectiveEnabled: mcpEnabled,
    endpointUrl: appUrl("/api/mcp"),
    // La superficie vera, non un elenco riscritto a mano: se domani un tool
    // entra o esce, questa lista lo dice da sola.
    toolNames: MCP_TOOL_NAMES,
    // Quello dell'azienda corrente: se non esiste ancora, l'email che avrà.
    serviceAccountEmail: serviceAccount?.email ?? serviceAccountEmailFor(await currentOrganizationId()),
    serviceAccountExists: serviceAccount !== null,
    tokens: mcpTokens,
    // Intestare un token a un altro utente è dell'owner: un admin vede la
    // tabella, ma non emette credenziali per il connettore.
    canIssueTokens: isOwner(actor),
  };

  const billing = billingVisible && invoicingState;
  const advanced = exportVisible || importCard || supportVisible || deleteCard;

  // L'indice mostra solo le sezioni che questa persona vede davvero.
  const groups: SettingsNavGroup[] = [
    {
      label: "Workspace",
      items: [
        { id: "generale", label: "Generale", icon: <Settings2 /> },
        { id: "moduli", label: "Moduli", icon: <Blocks /> },
        ...(billing ? [{ id: "azienda", label: "Azienda e fatturazione", icon: <Building2 /> }] : []),
        { id: "documenti", label: "Preventivi e fatture", icon: <FileText /> },
        { id: "task", label: "Task", icon: <ClipboardList /> },
      ],
    },
    {
      label: "Integrazioni",
      items: [
        { id: "notifiche", label: "Notifiche", icon: <Bell /> },
        { id: "connettore", label: "Connettore Claude", icon: <Plug /> },
        ...(canEdit ? [{ id: "form-lead", label: "Form dei siti", icon: <Plug /> }] : []),
      ],
    },
    {
      label: "Account",
      items: [
        ...(planUsage ? [{ id: "piano", label: "Piano e consumi", icon: <CreditCard /> }] : []),
        ...(advanced ? [{ id: "avanzate", label: "Dati e accessi", icon: <ShieldAlert /> }] : []),
      ],
    },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Impostazioni"
        description="Configurazione condivisa da tutto il team. I tuoi dati personali stanno nel profilo."
      />

      <SettingsLayout groups={groups} label="Sezioni delle impostazioni">
        <SettingsSection id="generale" title="Generale" description="Come si presenta la board e i valori di partenza.">
          <BrandSettingsForm settings={settings} canEdit={canEdit} />
          <BrandLogoCard logoUrl={settings.brandLogoUrl} canEdit={canEdit} />
          <AppDefaultsForm settings={settings} canEdit={canEdit} />
        </SettingsSection>

        <SettingsSection id="moduli" title="Moduli" description="Le parti della board che l'azienda usa.">
          <ModulesCard disabledModules={settings.disabledModules} canManage={canManageModules(actor)} />
        </SettingsSection>

        {billing ? (
          <SettingsSection
            id="azienda"
            title="Azienda e fatturazione"
            description="Chi emette le fatture e con quali dati."
          >
            <InvoicingCard state={invoicingState} canChangeMode={canChangeInvoicingMode(actor)} />
            <CompanyIdentityCard
              settings={settings}
              accounts={companyAccounts.map((a) => ({ id: a.id, name: a.name }))}
              canEdit={canEdit}
            />
          </SettingsSection>
        ) : null}

        <SettingsSection id="documenti" title="Preventivi e fatture" description="Numerazione e valori proposti sui nuovi documenti.">
          <QuoteSettingsForm settings={settings} canEdit={canEdit} />
          <InvoiceDefaultsForm settings={settings} canEdit={canEdit} />
        </SettingsSection>

        <SettingsSection id="task" title="Task">
          <TaskSettingsForm settings={settings} canEdit={canEdit} />
        </SettingsSection>

        <SettingsSection id="notifiche" title="Notifiche" description="Avvisi del team fuori dalla board.">
          <DiscordSettingsForm settings={settings} canEdit={canEdit} />
        </SettingsSection>


        <SettingsSection id="connettore" title="Connettore Claude">
          <ConnectorSettings canEdit={canEdit} mcp={mcp} />
        </SettingsSection>

        {canEdit ? (
          <SettingsSection id="form-lead" title="Form dei siti">
            <LeadFormSettings
              endpointUrl={appUrl("/api/v1/leads/intake")}
              tokens={leadFormTokens}
              canIssue={mcp.canIssueTokens}
              serviceAccountEmail={mcp.serviceAccountEmail}
              serviceAccountExists={mcp.serviceAccountExists}
            />
          </SettingsSection>
        ) : null}

        {planUsage ? (
          <SettingsSection id="piano" title="Piano e consumi">
            <PlanUsageCard usage={planUsage} />
          </SettingsSection>
        ) : null}

        {advanced ? (
          <SettingsSection
            id="avanzate"
            title="Dati e accessi"
            description="Esportare o importare i dati dell'azienda, l'accesso del supporto e la cancellazione."
          >
            {/* Ancora delle notifiche di esportazione pronta (EXPORT_NOTIFICATION_URL). */}
            {exportVisible ? (
              <div id="esportazione" className="scroll-mt-16">
                <OrganizationExportCard initialJob={latestExport} />
              </div>
            ) : null}
            {importCard ? <OrganizationImportCard initialJob={importCard.latestJob} maxBytes={importCard.maxBytes} /> : null}
            {supportVisible ? (
              <SupportAccessCard grant={supportGrant} entries={supportEntries} canManage={canManageSupportAccess(actor)} />
            ) : null}
            {deleteCard ? <DeleteOrganizationCard {...deleteCard} /> : null}
          </SettingsSection>
        ) : null}
      </SettingsLayout>
    </div>
  );
}
