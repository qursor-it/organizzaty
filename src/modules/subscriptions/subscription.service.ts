import type { Prisma, SubscriptionStatus } from "@/generated/prisma/client";
import type { PlatformDbClient } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { deletionNoticesReady } from "@/modules/org-deletion/org-deletion.notices";
import { recordPlatformAudit, writePlatformAudit, type PlatformAuditEntry } from "@/modules/platform/platform-audit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import type { AuditInput } from "@/modules/audit/audit.types";
import { invalidateEntitlements, UNLIMITED_OVERRIDE } from "./subscription.entitlements";
import {
  organizationOverridesSchema,
  planDetailsSchema,
  planLimitsSchema,
  planModulesSchema,
  platformSettingsSchema,
  registrationSettingsSchema,
  type OrganizationOverridesInput,
  type PlanDetailsInput,
  type PlanLimitsInput,
  type PlanModulesInput,
  type PlatformSettingsInput,
  type RegistrationSettingsInput,
} from "./subscription.schema";
import * as repo from "./subscription.repository";

/**
 * Scritture su piani e abbonamenti: le userà il pannello di piattaforma di B5. Ognuna
 * invalida la cache degli entitlements, cosi' la lettura successiva vede il valore nuovo.
 * Il database le permette solo a `platformDb`. Tutte scrivono in `PlatformAuditLog`;
 * le due che toccano una singola azienda scrivono anche `AuditLog` nel contesto dell'azienda.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Valore di partenza della fascia di prova (la colonna `PlatformSettings.defaultPlanKey` nasce "team")
 * e fascia di ripiego degli helper di test. Il codice di produzione legge la colonna, non questa costante.
 */
export const DEFAULT_TRIAL_PLAN_KEY = "team";

interface ActorOptions {
  /** Chi ha fatto la modifica, per l'audit dell'azienda; assente = sistema. */
  userId?: string | null;
  /** L'amministratore del pannello, per il registro di piattaforma; assente o `null` = sistema (test, script, cron). */
  platformActor?: PlatformAdminActor | null;
}

/** Modifica a una sola azienda: stesso `before`/`after` nel registro del cliente e in quello di piattaforma. */
async function auditOrganization(
  organizationId: string,
  options: ActorOptions,
  action: AuditInput["action"] & PlatformAuditEntry["action"],
  entityId: string,
  before: unknown,
  after: unknown,
) {
  await withOrganization(organizationId, () =>
    writeAuditLog({ userId: options.userId ?? null, action, entityType: "Subscription", entityId, before, after }),
  );
  await writePlatformAudit({
    actor: options.platformActor ?? null,
    action,
    organizationId,
    entityType: "Subscription",
    entityId,
    before,
    after,
  });
}

const planSnapshot = (p: { storageLimitBytes: bigint | null; userLimit: number | null; provisional: boolean }) => ({
  storageLimitBytes: p.storageLimitBytes === null ? null : Number(p.storageLimitBytes),
  userLimit: p.userLimit,
  provisional: p.provisional,
});

/** Valori validati (interi >= 0, `null` = nessun limite), invalida la cache e scrive l'audit. */
export async function updatePlanLimits(planId: string, rawInput: PlanLimitsInput, options: ActorOptions = {}): Promise<void> {
  const input = planLimitsSchema.parse(rawInput);
  const before = await repo.findPlan(planId);
  if (!before) throw new Error(`Fascia sconosciuta: ${planId}`);
  const data: Prisma.PlanUpdateInput = { provisional: false };
  if (input.storageLimitBytes !== undefined) {
    data.storageLimitBytes = input.storageLimitBytes === null ? null : BigInt(input.storageLimitBytes);
  }
  if (input.userLimit !== undefined) data.userLimit = input.userLimit;
  const after = await repo.updatePlan(planId, data);
  // Una fascia vale per molte aziende: si dimentica tutto.
  invalidateEntitlements();
  await writePlatformAudit({
    actor: options.platformActor ?? null,
    action: "plan.limits_changed",
    entityType: "Plan",
    entityId: planId,
    before: planSnapshot(before),
    after: planSnapshot(after),
  });
}

type SettingsRow = NonNullable<Awaited<ReturnType<typeof repo.findPlatformSettings>>>;

const settingsSnapshot = (s: SettingsRow) => ({
  trialDays: s.trialDays,
  lockedDeleteDays: s.lockedDeleteDays,
  defaultPlanKey: s.defaultPlanKey,
  deletionGraceDays: s.deletionGraceDays,
  legalAcceptanceRetentionMonths: s.legalAcceptanceRetentionMonths,
  deletionRunEnabled: s.deletionRunEnabled,
  deletionRunEnabledSince: s.deletionRunEnabledSince?.toISOString() ?? null,
  autoDeleteLocked: s.autoDeleteLocked,
  autoDeleteLockedSince: s.autoDeleteLockedSince?.toISOString() ?? null,
  importEnabled: s.importEnabled,
});

/** Chiavi delle impostazioni di cancellazione: se ce n'e' una la riga di registro e' `deletion.settings_changed` (i giorni di blocco restano nelle impostazioni generali). */
export const DELETION_SETTING_KEYS = ["deletionGraceDays", "legalAcceptanceRetentionMonths", "deletionRunEnabled", "autoDeleteLocked"] as const;

/** Dati da scrivere per le impostazioni gia' validate; la fascia di prova deve esistere. */
async function settingsData(
  input: ReturnType<typeof platformSettingsSchema.parse>,
  before: SettingsRow,
  client?: PlatformDbClient,
): Promise<Prisma.PlatformSettingsUpdateInput> {
  const data: Prisma.PlatformSettingsUpdateInput = {};
  if (input.trialDays !== undefined) data.trialDays = input.trialDays;
  if (input.lockedDeleteDays !== undefined) data.lockedDeleteDays = input.lockedDeleteDays;
  if (input.deletionGraceDays !== undefined) data.deletionGraceDays = input.deletionGraceDays;
  if (input.legalAcceptanceRetentionMonths !== undefined) data.legalAcceptanceRetentionMonths = input.legalAcceptanceRetentionMonths;
  // Accendere (falso -> vero) vuole posta e APP_URL e scrive l'ora; spegnere e' sempre possibile e lascia l'ora com'e'.
  const turningOn = (next: boolean | undefined, current: boolean) => next === true && !current;
  const runOn = turningOn(input.deletionRunEnabled, before.deletionRunEnabled);
  const lockedOn = turningOn(input.autoDeleteLocked, before.autoDeleteLocked);
  if ((runOn || lockedOn) && !deletionNoticesReady()) {
    throw new Error("Non si puo' accendere: servono la posta in uscita (SMTP) e un APP_URL pubblico per gli avvisi");
  }
  if (input.deletionRunEnabled !== undefined) {
    data.deletionRunEnabled = input.deletionRunEnabled;
    if (runOn) data.deletionRunEnabledSince = new Date();
  }
  if (input.autoDeleteLocked !== undefined) {
    data.autoDeleteLocked = input.autoDeleteLocked;
    if (lockedOn) data.autoDeleteLockedSince = new Date();
  }
  if (input.importEnabled !== undefined) data.importEnabled = input.importEnabled;
  if (input.defaultPlanKey !== undefined) {
    if (!(await repo.findPlanByKey(input.defaultPlanKey, client))) throw new Error(`Fascia sconosciuta: ${input.defaultPlanKey}`);
    data.defaultPlanKey = input.defaultPlanKey;
  }
  return data;
}

/** Scrive le impostazioni con il `client` dato (anche di una transazione); niente cache, niente registro. */
export async function writePlatformSettings(
  rawInput: PlatformSettingsInput,
  client?: PlatformDbClient,
): Promise<{ before: unknown; after: unknown }> {
  const input = platformSettingsSchema.parse(rawInput);
  // Dentro una transazione la riga si blocca prima di leggerla: due modifiche quasi insieme (spegni e accendi) si mettono in fila
  // e il passaggio falso -> vero (che scrive l'ora) si decide sempre sul valore gia' scritto dall'altra.
  if (client) await client.$queryRaw`SELECT "id" FROM "PlatformSettings" WHERE "id" = 'platform' FOR UPDATE`;
  const before = await repo.findPlatformSettings(client);
  if (!before) throw new Error("Riga PlatformSettings mancante");
  const after = await repo.updatePlatformSettings(await settingsData(input, before, client), client);
  return { before: settingsSnapshot(before), after: settingsSnapshot(after) };
}

const registrationSnapshot = (s: SettingsRow) => ({
  registrationOpen: s.registrationOpen,
  registrationDailyCap: s.registrationDailyCap,
  termsUrl: s.termsUrl,
  termsVersion: s.termsVersion,
  privacyUrl: s.privacyUrl,
  privacyVersion: s.privacyVersion,
});

/**
 * Tetto giornaliero e testi legali della registrazione, con il `client` dato; niente cache, niente registro.
 * Le colonne non indicate restano come sono.
 */
export async function writeRegistrationSettings(
  rawInput: RegistrationSettingsInput,
  client?: PlatformDbClient,
): Promise<{ before: unknown; after: unknown }> {
  const input = registrationSettingsSchema.parse(rawInput);
  const before = await repo.findPlatformSettings(client);
  if (!before) throw new Error("Riga PlatformSettings mancante");
  const after = await repo.updatePlatformSettings(input, client);
  return { before: registrationSnapshot(before), after: registrationSnapshot(after) };
}

/** Accende o spegne un interruttore della registrazione, con il `client` dato. Le precondizioni le controlla chi chiama. */
export async function writeRegistrationSwitch(
  enabled: boolean,
  client?: PlatformDbClient,
): Promise<{ before: unknown; after: unknown }> {
  const before = await repo.findPlatformSettings(client);
  if (!before) throw new Error("Riga PlatformSettings mancante");
  const after = await repo.updatePlatformSettings({ registrationOpen: enabled }, client);
  return { before: registrationSnapshot(before), after: registrationSnapshot(after) };
}

/** Fascia delle nuove aziende in prova, modifica e riga di registro nella stessa transazione. */
export async function setDefaultPlan(admin: PlatformAdminActor, planKey: string, reason?: string): Promise<void> {
  await repo.inTransaction(async (tx) => {
    const change = await writePlatformSettings({ defaultPlanKey: planKey }, tx);
    await recordPlatformAudit(
      { actor: admin, action: "platform_settings.default_plan_changed", entityType: "PlatformSettings", entityId: "platform", reason, ...change },
      tx,
    );
  });
  invalidateEntitlements();
}

const fullPlanSnapshot = (p: {
  name: string;
  priceCents: number | null;
  storageLimitBytes: bigint | null;
  userLimit: number | null;
  allModules: boolean;
  modules: string[];
  provisional: boolean;
}) => ({ ...planSnapshot(p), name: p.name, priceCents: p.priceCents, allModules: p.allModules, modules: p.modules });

export interface PlanChanges {
  limits?: PlanLimitsInput;
  details?: PlanDetailsInput;
  modules?: PlanModulesInput;
}

/** Scrive limiti, nome, prezzo e moduli di una fascia con il `client` dato; `provisional` torna `false`. Niente cache, niente registro. */
export async function writePlanChanges(
  planId: string,
  changes: PlanChanges,
  client?: PlatformDbClient,
): Promise<{ before: unknown; after: unknown }> {
  const limits = changes.limits === undefined ? undefined : planLimitsSchema.parse(changes.limits);
  const details = changes.details === undefined ? undefined : planDetailsSchema.parse(changes.details);
  const modules = changes.modules === undefined ? undefined : planModulesSchema.parse(changes.modules);
  const before = await repo.findPlan(planId, client);
  if (!before) throw new Error(`Fascia sconosciuta: ${planId}`);
  const data: Prisma.PlanUpdateInput = { provisional: false };
  if (limits?.storageLimitBytes !== undefined) data.storageLimitBytes = limits.storageLimitBytes === null ? null : BigInt(limits.storageLimitBytes);
  if (limits?.userLimit !== undefined) data.userLimit = limits.userLimit;
  if (details) {
    data.name = details.name;
    if (details.priceCents !== undefined) data.priceCents = details.priceCents;
  }
  if (modules) {
    data.allModules = modules.modules === "all";
    data.modules = modules.modules === "all" ? [] : [...new Set(modules.modules)];
  }
  const after = await repo.updatePlan(planId, data, client);
  return { before: fullPlanSnapshot(before), after: fullPlanSnapshot(after) };
}

/** Moduli di una fascia, modifica e riga di registro nella stessa transazione; vale subito per tutte le aziende. */
export async function updatePlanModules(admin: PlatformAdminActor, planId: string, input: PlanModulesInput, reason?: string): Promise<void> {
  await repo.inTransaction(async (tx) => {
    const change = await writePlanChanges(planId, { modules: input }, tx);
    await recordPlatformAudit(
      { actor: admin, action: "plan.modules_changed", entityType: "Plan", entityId: planId, reason, ...change },
      tx,
    );
  });
  invalidateEntitlements();
}

/**
 * Cambio euro-dollaro, giorni di prova e giorni di blocco. Il cambio e' in cache per ogni azienda:
 * si dimentica tutto. Se la riga `platform` manca e' un errore (i valori vivono solo nel database).
 */
export async function updatePlatformSettings(rawInput: PlatformSettingsInput, options: ActorOptions = {}): Promise<void> {
  const input = platformSettingsSchema.parse(rawInput);
  const before = await repo.findPlatformSettings();
  if (!before) throw new Error("Riga PlatformSettings mancante");
  const after = await repo.updatePlatformSettings(await settingsData(input, before));
  invalidateEntitlements();
  await writePlatformAudit({
    actor: options.platformActor ?? null,
    action: "platform_settings.changed",
    entityType: "PlatformSettings",
    entityId: "platform",
    before: settingsSnapshot(before),
    after: settingsSnapshot(after),
  });
}

type OverrideInput = number | null | "unlimited" | undefined;

function toOverride(value: OverrideInput): number | null | undefined {
  if (value === "unlimited") return UNLIMITED_OVERRIDE;
  return value;
}

/** Una modifica a un abbonamento gia' scritta: serve a registrarla (cliente e piattaforma) e a invalidare la cache. */
export interface SubscriptionChange {
  action: "subscription.overrides_changed" | "subscription.status_changed";
  entityId: string;
  before: unknown;
  after: unknown;
}

/**
 * Registro del cliente e cache dopo una modifica gia' confermata. Il pannello di piattaforma scrive la
 * riga di `PlatformAuditLog` dentro la propria transazione e chiama questa solo dopo il commit.
 */
export async function afterSubscriptionChange(
  organizationId: string,
  change: SubscriptionChange,
  options: Pick<ActorOptions, "userId"> = {},
): Promise<void> {
  invalidateEntitlements(organizationId);
  await withOrganization(organizationId, () =>
    writeAuditLog({
      userId: options.userId ?? null,
      action: change.action,
      entityType: "Subscription",
      entityId: change.entityId,
      before: change.before,
      after: change.after,
    }),
  );
}

/** Scrive gli override con il `client` dato (anche di una transazione); niente cache, niente registro. */
export async function writeOrganizationOverrides(
  organizationId: string,
  rawInput: OrganizationOverridesInput,
  client?: PlatformDbClient,
): Promise<SubscriptionChange> {
  const input = organizationOverridesSchema.parse(rawInput);
  const before = await repo.findSubscription(organizationId, client);
  if (!before) throw new Error(`Abbonamento mancante per l'azienda ${organizationId}`);

  const data: Prisma.SubscriptionUncheckedUpdateInput = {};
  const storage = toOverride(input.storageBytes);
  if (storage !== undefined) data.storageLimitBytesOverride = storage === null ? null : BigInt(storage);
  const users = toOverride(input.users);
  if (users !== undefined) data.userLimitOverride = users;
  if (input.modules !== undefined) {
    data.modulesOverride = input.modules === null ? [] : input.modules === "all" ? ["*"] : [...new Set(input.modules)];
  }

  const after = await repo.updateSubscription(organizationId, data, client);
  const pick = (s: typeof after) => ({
    storageLimitBytesOverride: s.storageLimitBytesOverride === null ? null : Number(s.storageLimitBytesOverride),
    userLimitOverride: s.userLimitOverride,
    modulesOverride: s.modulesOverride,
  });
  return { action: "subscription.overrides_changed", entityId: after.id, before: pick(before), after: pick(after) };
}

/** `null` torna alla fascia, `"unlimited"` (o -1) salva la sentinella -1, `undefined` non tocca; mai altri negativi. */
export async function setOrganizationOverrides(
  organizationId: string,
  rawInput: OrganizationOverridesInput,
  options: ActorOptions = {},
): Promise<void> {
  const change = await writeOrganizationOverrides(organizationId, rawInput);
  invalidateEntitlements(organizationId);
  await auditOrganization(organizationId, options, change.action, change.entityId, change.before, change.after);
}

export interface SubscriptionStatusPatch {
  status?: SubscriptionStatus;
  trialEndsAt?: Date | null;
  currentPeriodEndsAt?: Date | null;
  planId?: string;
}

/** Scrive stato, scadenze e fascia con il `client` dato (anche di una transazione); niente cache, niente registro. */
export async function writeSubscriptionStatus(
  organizationId: string,
  patch: SubscriptionStatusPatch,
  client?: PlatformDbClient,
): Promise<SubscriptionChange> {
  const before = await repo.findSubscription(organizationId, client);
  if (!before) throw new Error(`Abbonamento mancante per l'azienda ${organizationId}`);

  const data: Prisma.SubscriptionUncheckedUpdateInput = {};
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.trialEndsAt !== undefined) {
    data.trialEndsAt = patch.trialEndsAt;
    // Scadenza nuova: gli avvisi di fine prova ripartono da capo.
    data.lastWarningDays = null;
  }
  if (patch.currentPeriodEndsAt !== undefined) data.currentPeriodEndsAt = patch.currentPeriodEndsAt;
  if (patch.status !== undefined || patch.trialEndsAt !== undefined || patch.currentPeriodEndsAt !== undefined) {
    // Stato o scadenze nuovi: la data di cancellazione cambia o non c'e' piu', gli avvisi di cancellazione ripartono da capo.
    data.lastDeletionWarningDays = null;
    data.deletionWarnedAt = null;
  }
  if (patch.planId !== undefined) data.planId = patch.planId;

  const after = await repo.updateSubscription(organizationId, data, client);
  const pick = (s: typeof after) => ({
    status: s.status,
    trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
    currentPeriodEndsAt: s.currentPeriodEndsAt?.toISOString() ?? null,
    planId: s.planId,
  });
  return { action: "subscription.status_changed", entityId: after.id, before: pick(before), after: pick(after) };
}

export async function setSubscriptionStatus(
  organizationId: string,
  patch: SubscriptionStatusPatch,
  options: ActorOptions = {},
): Promise<void> {
  const change = await writeSubscriptionStatus(organizationId, patch);
  invalidateEntitlements(organizationId);
  await auditOrganization(organizationId, options, change.action, change.entityId, change.before, change.after);
}

async function requirePlan(planKey: string) {
  const plan = await repo.findPlanByKey(planKey);
  if (!plan) throw new Error(`Fascia sconosciuta: ${planKey}`);
  return plan;
}

/**
 * Abbonamento di prova di una nuova azienda sul client dato (anche quello di una transazione): durata da
 * `PlatformSettings.trialDays`. Non tocca la cache degli entitlements: la invalida chi chiama dopo il commit.
 */
export async function insertTrialSubscription(
  organizationId: string,
  planKey: string | undefined,
  now: Date,
  client?: PlatformDbClient,
): Promise<void> {
  const settings = await repo.findPlatformSettings(client);
  if (!settings) throw new Error("Riga PlatformSettings mancante: impossibile calcolare la durata della prova");
  // Senza fascia indicata vale quella scelta nel pannello (`PlatformSettings.defaultPlanKey`).
  const plan = await repo.findPlanByKey(planKey ?? settings.defaultPlanKey, client);
  if (!plan) throw new Error(`Fascia sconosciuta: ${planKey ?? settings.defaultPlanKey}`);
  await repo.insertSubscription(
    {
      organizationId,
      planId: plan.id,
      status: "trial",
      trialEndsAt: new Date(now.getTime() + settings.trialDays * DAY_MS),
    },
    client,
  );
}

/** Abbonamento di prova di una nuova azienda: durata da `PlatformSettings.trialDays`. */
export async function createTrialSubscription(
  organizationId: string,
  planKey?: string,
  now: Date = new Date(),
): Promise<void> {
  await insertTrialSubscription(organizationId, planKey, now);
  invalidateEntitlements(organizationId);
}

/**
 * Abbonamento attivo, senza scadenza e con tutti i limiti a "nessun limite" (override -1):
 * per le aziende dei test e degli script che non si occupano di piani.
 */
export async function createUnlimitedActiveSubscription(
  organizationId: string,
  planKey: string = DEFAULT_TRIAL_PLAN_KEY,
): Promise<void> {
  const plan = await requirePlan(planKey);
  await repo.insertSubscription({
    organizationId,
    planId: plan.id,
    status: "active",
    storageLimitBytesOverride: BigInt(UNLIMITED_OVERRIDE),
    userLimitOverride: UNLIMITED_OVERRIDE,
  });
  invalidateEntitlements(organizationId);
}
