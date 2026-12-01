import { z } from "zod";
import type { PlatformDbClient } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { asPlatform, type PlatformAdminActor } from "@/lib/platform/as-platform";
import { rateLimit } from "@/lib/rate-limit";
import { hasFeature } from "@/lib/edition";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { sendSecurityNotice } from "@/modules/mailer/security-notice";
import { deleteConfirmedTotp } from "@/modules/totp/totp.repository";
import { recordPlatformAudit, type PlatformAuditEntry } from "@/modules/platform/platform-audit";
import { mailOwners } from "@/modules/support/support.service";
import { getEntitlements, invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import type { OrganizationOverridesInput, PlatformSettingsInput, RegistrationSettingsInput } from "@/modules/subscriptions/subscription.schema";
import * as subscriptionRepo from "@/modules/subscriptions/subscription.repository";
import { previewDeletions, type DeletionPreview } from "@/modules/subscriptions/subscription.deletion-preview";
import {
  afterSubscriptionChange,
  writeOrganizationOverrides,
  writePlanChanges,
  writePlatformSettings,
  DELETION_SETTING_KEYS,
  writeRegistrationSettings,
  writeRegistrationSwitch,
  writeSubscriptionStatus,
  type PlanChanges,
  type SubscriptionChange,
  type SubscriptionStatusPatch,
} from "@/modules/subscriptions/subscription.service";
import {
  getRegistrationState,
  registrationPrerequisites,
  type RegistrationKind,
  type RegistrationState,
} from "@/modules/registration/registration.settings";
import { getStorageUsedBytes } from "@/modules/subscriptions/subscription.storage";
import { computeAccessState, type AccessState } from "@/modules/subscriptions/subscription.state";
import { countActiveSeats } from "@/modules/subscriptions/subscription.users";
import {
  type OrganizationMeta,
  type OrganizationQuery,
  type PlanRow,
  type PlatformAuditRow,
  type PlatformSettingsRow,
  type RegistrationActivity,
  type SignupSource,
  type SubscriptionMeta,
  type TotpMemberRow,
  AUDIT_PAGE_SIZE,
  ORGANIZATIONS_PAGE_SIZE,
} from "./platform.repository";

export { AUDIT_PAGE_SIZE, ORGANIZATIONS_PAGE_SIZE };
export type {
  OrganizationQuery,
  PlanRow,
  PlatformAuditRow,
  PlatformSettingsRow,
  RegistrationActivity,
  SignupSource,
  SubscriptionMeta,
  TotpMemberRow,
};

export type OrganizationRow = {
  id: string;
  name: string;
  createdAt: Date;
  state: AccessState;
  planKey: string;
  planName: string;
  trialEndsAt: Date | null;
  signupSource: SignupSource;
  users: number;
  storageUsedBytes: number;
  storageLimitBytes: number | null;
  ownerName: string | null;
  ownerEmail: string | null;
  lastLoginAt: Date | null;
};

export type OrganizationDetail = {
  organization: OrganizationRow;
  subscription: SubscriptionMeta;
  usersLimit: number | null;
  audit: PlatformAuditRow[];
};

/** Quante aziende di pagina si interrogano insieme per i consumi. */
const USAGE_CONCURRENCY = 5;

type Usage = Pick<
  OrganizationRow,
  "users" | "storageUsedBytes" | "storageLimitBytes"
> & { usersLimit: number | null };

/**
 * * Le cifre di consumo di un'azienda, dalle funzioni di B3 dentro il suo contesto (con le loro
 * cache da 15 e 30 secondi). Se la lettura fallisce la riga resta leggibile, con zeri: il pannello
 * non deve cadere per un'azienda sola.
 */
async function readUsage(organizationId: string): Promise<Usage> {
  try {
    return await withOrganization(organizationId, async () => {
      // Prima i diritti da soli: le altre letture li chiedono di nuovo e, a cache fredda, in
      // parallelo leggerebbero l'abbonamento piu' volte.
      const entitlements = await getEntitlements(organizationId);
      const [storageUsedBytes, users] = await Promise.all([
        getStorageUsedBytes(organizationId),
        countActiveSeats(organizationId),
      ]);
      return {
        users,
        usersLimit: entitlements.limits.users,
        storageUsedBytes,
        storageLimitBytes: entitlements.limits.storageBytes,
      };
    });
  } catch (error) {
    console.error("[piattaforma] consumi non letti per l'azienda", organizationId, error);
    return { users: 0, usersLimit: null, storageUsedBytes: 0, storageLimitBytes: null };
  }
}

function toRow(meta: OrganizationMeta, usage: Usage): OrganizationRow {
  return {
    ...meta,
    users: usage.users,
    storageUsedBytes: usage.storageUsedBytes,
    storageLimitBytes: usage.storageLimitBytes,
  };
}

async function usageFor(ids: string[]): Promise<Usage[]> {
  const out: Usage[] = [];
  for (let i = 0; i < ids.length; i += USAGE_CONCURRENCY) {
    out.push(...(await Promise.all(ids.slice(i, i + USAGE_CONCURRENCY).map(readUsage))));
  }
  return out;
}

/** Una pagina di aziende: metadati dal repository dedicato, consumi solo per le righe della pagina. */
export async function listOrganizations(
  admin: PlatformAdminActor,
  query: OrganizationQuery,
): Promise<{ rows: OrganizationRow[]; total: number }> {
  const { rows: metas, total } = await asPlatform(admin, (repo) => repo.listOrganizationMetas(query));
  const usage = await usageFor(metas.map((m) => m.id));
  return { rows: metas.map((m, i) => toRow(m, usage[i]!)), total };
}

export async function listPlanOptions(admin: PlatformAdminActor): Promise<{ key: string; name: string }[]> {
  return asPlatform(admin, (repo) => repo.listPlanOptions());
}

/** Scheda di un'azienda; `null` se non esiste. Solo metadati, consumi e ultime righe del registro. */
export async function getOrganizationDetail(admin: PlatformAdminActor, id: string): Promise<OrganizationDetail | null> {
  const found = await asPlatform(admin, (repo) => repo.findOrganizationMeta(id));
  if (!found) return null;
  const [usage, audit] = await Promise.all([
    readUsage(id),
    asPlatform(admin, (repo) => repo.listAuditForOrganization(id)),
  ]);
  return { organization: toRow(found.meta, usage), subscription: found.subscription, usersLimit: usage.usersLimit, audit };
}

/** Una pagina del registro di piattaforma. */
export async function listPlatformAudit(
  admin: PlatformAdminActor,
  page: number,
): Promise<{ rows: PlatformAuditRow[]; total: number }> {
  return asPlatform(admin, (repo) => repo.listAuditPage(page));
}

// ---------------------------------------------------------------------------------------------
// Azioni sulla scheda dell'azienda (B5a, task 9).
//
// Ognuna apre una transazione su `platformDb` (via `asPlatform`), scrive la modifica e la riga di
// `PlatformAuditLog` con `recordPlatformAudit` stretto nella stessa transazione: o tutte e due o
// nessuna. Solo dopo il commit invalida la cache dei diritti e scrive il registro del cliente
// (best effort, come in B3). Non passano da `setSubscriptionStatus` / `setOrganizationOverrides`,
// che scrivono il registro di piattaforma best effort e restano per script, cron e test.
// ---------------------------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_REASON = 10;
const MAX_NOTE = 2000;
const ACTIONS_PER_MINUTE = 60;

const reasonSchema = z.string().trim().min(MIN_REASON, `Il motivo deve avere almeno ${MIN_REASON} caratteri`).max(500);

/** Argine a uno script impazzito: 60 azioni al minuto per amministratore. */
async function limitActions(admin: PlatformAdminActor): Promise<void> {
  const result = await rateLimit(`platform:action:${admin.id}`, ACTIONS_PER_MINUTE, 60_000);
  if (!result.ok) throw new Error("Troppe azioni in poco tempo: riprova fra un minuto");
}

interface Applied {
  change: SubscriptionChange;
  /** Nome dell'azione nel registro di piattaforma; assente = quello della modifica. */
  platformAction?: PlatformAuditEntry["action"];
  /** `false` = il registro del cliente non si scrive (la nota e' interna alla piattaforma). */
  customerAudit?: boolean;
}

type Sub = NonNullable<Awaited<ReturnType<typeof subscriptionRepo.findSubscription>>>;

/**
 * Esegue `body` in transazione insieme alla riga di registro e, a transazione chiusa, invalida la
 * cache e scrive il registro del cliente. `body` ritorna `null` per un no-op: nessuna riga.
 */
async function applyToSubscription(
  admin: PlatformAdminActor,
  organizationId: string,
  reason: string | undefined,
  body: (tx: PlatformDbClient, sub: Sub) => Promise<Applied | null>,
): Promise<void> {
  const cleanReason = reason === undefined ? undefined : reasonSchema.parse(reason);
  await limitActions(admin);
  const applied = await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const sub = await subscriptionRepo.findSubscription(organizationId, tx);
      if (!sub) throw new Error("Abbonamento non trovato");
      const result = await body(tx, sub);
      if (!result) return null;
      await recordPlatformAudit(
        {
          actor: admin,
          action: result.platformAction ?? result.change.action,
          organizationId,
          entityType: "Subscription",
          entityId: result.change.entityId,
          reason: cleanReason,
          before: result.change.before,
          after: result.change.after,
        },
        tx,
      );
      return result;
    }),
  );
  if (!applied) return;
  if (applied.customerAudit === false) invalidateEntitlements(organizationId);
  // Nel registro del cliente l'autore e' il sistema: l'amministratore non e' un suo utente (lo dice il registro di piattaforma).
  else await afterSubscriptionChange(organizationId, applied.change, { userId: null });
}

export async function changePlan(admin: PlatformAdminActor, organizationId: string, planKey: string): Promise<void> {
  await applyToSubscription(admin, organizationId, undefined, async (tx, sub) => {
    const plan = await subscriptionRepo.findPlanByKey(planKey, tx);
    if (!plan) throw new Error(`Fascia sconosciuta: ${planKey}`);
    if (plan.id === sub.planId) return null;
    return { change: await writeSubscriptionStatus(organizationId, { planId: plan.id }, tx), platformAction: "subscription.plan_changed" };
  });
}

const extendDaysSchema = z.number().int().min(1, "La proroga va da 1 a 60 giorni").max(60, "La proroga va da 1 a 60 giorni");

/** Prolunga la prova di `days` giorni, da oggi o dalla scadenza se ancora futura. */
export async function extendTrial(
  admin: PlatformAdminActor,
  organizationId: string,
  input: { days: number },
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const days = extendDaysSchema.parse(input.days);
  await applyToSubscription(admin, organizationId, reason, async (tx, sub) => {
    if (sub.status !== "trial") throw new Error("La proroga vale solo per le aziende in prova");
    const from = sub.trialEndsAt && sub.trialEndsAt.getTime() > now.getTime() ? sub.trialEndsAt : now;
    const trialEndsAt = new Date(from.getTime() + days * DAY_MS);
    if (trialEndsAt.getTime() <= now.getTime()) throw new Error("La nuova scadenza non puo' essere nel passato");
    return { change: await writeSubscriptionStatus(organizationId, { trialEndsAt }, tx), platformAction: "subscription.trial_extended" };
  });
}

/** Da prova ad attiva. Senza fine del periodo l'abbonamento non scade e la scadenza della prova non serve piu'. */
export async function activateOrganization(
  admin: PlatformAdminActor,
  organizationId: string,
  input: { periodEndsAt: Date | null },
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const periodEndsAt = input.periodEndsAt;
  if (periodEndsAt && !(periodEndsAt.getTime() > now.getTime())) throw new Error("La fine del periodo deve essere futura");
  await applyToSubscription(admin, organizationId, reason, async (tx, sub) => {
    if (sub.status !== "trial") throw new Error("Si attivano solo le aziende in prova");
    const patch: SubscriptionStatusPatch = { status: "active", currentPeriodEndsAt: periodEndsAt };
    if (periodEndsAt === null) patch.trialEndsAt = null;
    return { change: await writeSubscriptionStatus(organizationId, patch, tx), platformAction: "subscription.activated" };
  });
}

/** Per sospendere va riscritto il nome dell'azienda: il confronto lo fa il server. */
/** L'azienda che esiste ma non ha un abbonamento (la scheda non si puo' costruire), o `null`. */
export async function findOrganizationWithoutSubscription(
  admin: PlatformAdminActor,
  id: string,
): Promise<{ id: string; name: string } | null> {
  return asPlatform(admin, (repo) => repo.findOrganizationWithoutSubscription(id));
}

export async function suspendOrganization(
  admin: PlatformAdminActor,
  organizationId: string,
  reason: string,
  confirmName: string,
): Promise<void> {
  reasonSchema.parse(reason);
  const org = await asPlatform(admin, (repo) => repo.findOrganizationMeta(organizationId));
  if (!org) throw new Error("Azienda non trovata");
  if (confirmName.trim() !== org.meta.name.trim()) throw new Error("Il nome riscritto non coincide con quello dell'azienda");
  await applyToSubscription(admin, organizationId, reason, async (tx, sub) => {
    if (sub.status === "suspended") return null;
    if (sub.status === "deleting") throw new Error("L'azienda e' in cancellazione");
    return { change: await writeSubscriptionStatus(organizationId, { status: "suspended" }, tx), platformAction: "subscription.suspended" };
  });
}

/**
 * Toglie la sospensione. Con un periodo pagato torna `active`; senza periodo ma con una scadenza di
 * prova torna `trial` con la scadenza che c'era; senza nessuna delle due torna `active`. Ritorna lo stato
 * che ne risulta: un periodo o una prova scaduti lasciano l'azienda `locked`.
 */
export async function reactivateOrganization(
  admin: PlatformAdminActor,
  organizationId: string,
  reason: string,
  now: Date = new Date(),
): Promise<{ state: AccessState }> {
  let state: AccessState = "active";
  await applyToSubscription(admin, organizationId, reason, async (tx, sub) => {
    if (sub.status !== "suspended") throw new Error("L'azienda non e' sospesa");
    const next = sub.currentPeriodEndsAt || !sub.trialEndsAt ? "active" : "trial";
    state = computeAccessState({ ...sub, status: next }, now).state;
    return { change: await writeSubscriptionStatus(organizationId, { status: next }, tx), platformAction: "subscription.reactivated" };
  });
  return { state };
}

/**
 * Limiti e moduli di una sola azienda. Un limite utenti sotto gli utenti attivi e' ammesso (non toglie
 * nessuno): `usersOverLimit` lo segnala all'interfaccia.
 */
export async function setOrganizationLimits(
  admin: PlatformAdminActor,
  organizationId: string,
  input: OrganizationOverridesInput,
  reason: string,
): Promise<{ usersOverLimit: { seats: number; limit: number } | null }> {
  await applyToSubscription(admin, organizationId, reason, async (tx) => {
    const change = await writeOrganizationOverrides(organizationId, input, tx);
    if (JSON.stringify(change.before) === JSON.stringify(change.after)) return null;
    return { change };
  });
  const limit = (await getEntitlements(organizationId)).limits.users;
  if (limit === null) return { usersOverLimit: null };
  const seats = await withOrganization(organizationId, () => countActiveSeats(organizationId));
  return { usersOverLimit: seats > limit ? { seats, limit } : null };
}

/** Nota interna di piattaforma sull'abbonamento; vuota = la toglie. Non compare nel registro del cliente. */
export async function setSubscriptionNote(admin: PlatformAdminActor, organizationId: string, note: string): Promise<void> {
  const clean = z.string().trim().max(MAX_NOTE).parse(note);
  await applyToSubscription(admin, organizationId, undefined, async (tx, sub) => {
    const next = clean === "" ? null : clean;
    if ((sub.note ?? null) === next) return null;
    const updated = await subscriptionRepo.updateSubscription(organizationId, { note: next }, tx);
    return {
      change: { action: "subscription.status_changed", entityId: updated.id, before: { note: sub.note }, after: { note: updated.note } },
      platformAction: "subscription.note_changed",
      customerAudit: false,
    };
  });
}

/**
 * Accende o spegne l'accesso del supporto per un'azienda. In entrambi i casi, nella stessa transazione, si
 * revocano i consensi vivi (`revokedById` null = revocato dalla piattaforma) e la riga di registro
 * dice quanti; la sessione di supporto aperta cade alla richiesta dopo, perche' il controllo a ogni
 * richiesta legge anche l'interruttore. Se si e' revocato un consenso, gli owner ricevono l'email
 * di revoca gia' esistente (dopo il commit, dalla coda). Accendere revoca in silenzio i consensi vecchi e non scrive niente al cliente.
 * Ritorna quanti consensi sono stati revocati.
 */
export async function setSupportAccessEnabled(
  admin: PlatformAdminActor,
  organizationId: string,
  enabled: boolean,
  reason: string,
  now: Date = new Date(),
): Promise<{ revokedGrants: number }> {
  if (!hasFeature("supportAccess")) throw new Error("L'accesso del supporto non esiste in questa edizione");
  let revokedGrants = 0;
  let lastExpiry: Date | null = null;
  await applyToSubscription(admin, organizationId, reason, async (tx, sub) => {
    if (sub.supportAccessEnabled === enabled) return null;
    const updated = await subscriptionRepo.updateSubscription(organizationId, { supportAccessEnabled: enabled }, tx);
    // Accendendo e spegnendo si revoca ogni consenso ancora vivo: un consenso vale solo se dato con
    // l'interruttore acceso. Cosi' i consensi di prima del deploy e quelli nati in corsa con uno
    // spegnimento non rivivono alla riaccensione, e l'owner ne da' uno nuovo.
    const live = await tx.supportAccessGrant.findMany({
      where: { organizationId, revokedAt: null, expiresAt: { gt: now } },
      select: { expiresAt: true },
    });
    const { count } = await tx.supportAccessGrant.updateMany({
      where: { organizationId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, revokedById: null },
    });
    revokedGrants = count;
    lastExpiry = live.reduce<Date | null>((max, g) => (max && max > g.expiresAt ? max : g.expiresAt), null);
    return {
      change: {
        action: "subscription.status_changed",
        entityId: updated.id,
        before: { supportAccessEnabled: sub.supportAccessEnabled },
        after: { supportAccessEnabled: enabled, revokedGrants },
      },
      platformAction: enabled ? "support.access_enabled" : "support.access_disabled",
      customerAudit: false,
    };
  });
  // L'email di revoca va solo a chi aveva la scheda: quando si spegne.
  if (!enabled && revokedGrants > 0 && lastExpiry) await mailOwners(organizationId, "revoked", "la piattaforma", lastExpiry);
  return { revokedGrants };
}

// ---------------------------------------------------------------------------------------------
// Fasce e impostazioni di piattaforma (B5a, task 10). Valgono per tutti i clienti subito: la
// modifica e la riga di registro stanno nella stessa transazione, poi si dimentica ogni cache.
// ---------------------------------------------------------------------------------------------

export async function listPlans(admin: PlatformAdminActor): Promise<PlanRow[]> {
  return asPlatform(admin, (repo) => repo.listPlans());
}

export async function getPlatformSettings(admin: PlatformAdminActor): Promise<PlatformSettingsRow | null> {
  return asPlatform(admin, (repo) => repo.findPlatformSettingsRow());
}

/** Cosa cancellerebbe il prossimo giro del cron, per ciascun interruttore (sola lettura). */
export async function getDeletionPreview(admin: PlatformAdminActor): Promise<DeletionPreview> {
  if (!admin?.id) throw new Error("getDeletionPreview richiede un amministratore verificato");
  return previewDeletions(new Date());
}

/** Limiti, nome, prezzo e moduli di una fascia in una volta; `provisional` torna `false`. */
export async function savePlan(admin: PlatformAdminActor, planId: string, changes: PlanChanges, reason: string): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await limitActions(admin);
  await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const change = await writePlanChanges(planId, changes, tx);
      await recordPlatformAudit(
        { actor: admin, action: "plan.changed", entityType: "Plan", entityId: planId, reason: cleanReason, ...change },
        tx,
      );
    }),
  );
  invalidateEntitlements();
}

/** Giorni di prova, giorni di blocco, cambio e fascia di prova delle nuove aziende. */
export async function savePlatformSettings(admin: PlatformAdminActor, input: PlatformSettingsInput, reason: string): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await limitActions(admin);
  await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const change = await writePlatformSettings(input, tx);
      const isDeletion = DELETION_SETTING_KEYS.some((k) => (input as Record<string, unknown>)[k] !== undefined);
      await recordPlatformAudit(
        { actor: admin, action: isDeletion ? "deletion.settings_changed" : "platform_settings.changed", entityType: "PlatformSettings", entityId: "platform", reason: cleanReason, ...change },
        tx,
      );
    }),
  );
  invalidateEntitlements();
}

// ---------------------------------------------------------------------------------------------
// Registrazione aperta (C1): interruttori, testi legali e tetto giornaliero. Ogni modifica ha il
// motivo obbligatorio e la riga di registro nella stessa transazione. Si accende solo con le
// precondizioni a posto (lo decide questo servizio, non il form); si spegne sempre.
// ---------------------------------------------------------------------------------------------

export interface RegistrationPanel {
  state: RegistrationState;
  /** Cio' che manca per accendere ciascun interruttore; vuoto = si puo' accendere. */
  missing: Record<RegistrationKind, string[]>;
}

export async function getRegistrationPanel(admin: PlatformAdminActor): Promise<RegistrationPanel> {
  if (!admin?.id) throw new Error("getRegistrationPanel richiede un amministratore verificato");
  const [state, email] = await Promise.all([getRegistrationState(), registrationPrerequisites("email")]);
  return { state, missing: { email } };
}

/** Il riquadro "Registrazioni": in attesa, aziende nate nelle ultime 24 ore (contro il tetto), ultimo tetto raggiunto. */
export async function getRegistrationActivity(admin: PlatformAdminActor): Promise<RegistrationActivity> {
  return asPlatform(admin, (repo) => repo.readRegistrationActivity());
}

/**
 * Accende o spegne un interruttore. Accendere rifiuta se `registrationPrerequisites` non e' vuoto. Spegnere
 * e' sempre possibile e vale subito: ogni richiesta legge il database.
 */
export async function setRegistrationSwitch(
  admin: PlatformAdminActor,
  kind: RegistrationKind,
  enabled: boolean,
  reason: string,
): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  if (kind !== "email") throw new Error("Interruttore sconosciuto");
  await limitActions(admin);
  await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const current = await getRegistrationState(tx);
      // Gia' cosi': niente da scrivere e niente riga di registro.
      if (current.email === enabled) return;
      if (enabled) {
        const missing = await registrationPrerequisites(kind, tx);
        if (missing.length > 0) throw new Error(`Non si può accendere, manca: ${missing.join("; ")}`);
      }
      const change = await writeRegistrationSwitch(enabled, tx);
      await recordPlatformAudit(
        {
          actor: admin,
          action: enabled ? "registration.opened" : "registration.closed",
          entityType: "PlatformSettings",
          entityId: "platform",
          reason: cleanReason,
          ...change,
        },
        tx,
      );
    }),
  );
}

/** Indirizzo e versione di termini e privacy (https obbligatorio, versione obbligatoria con l'indirizzo). */
export async function saveRegistrationLegal(
  admin: PlatformAdminActor,
  input: Pick<RegistrationSettingsInput, "termsUrl" | "termsVersion" | "privacyUrl" | "privacyVersion">,
  reason: string,
): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await limitActions(admin);
  await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const change = await writeRegistrationSettings(
        { termsUrl: input.termsUrl, termsVersion: input.termsVersion, privacyUrl: input.privacyUrl, privacyVersion: input.privacyVersion },
        tx,
      );
      if (JSON.stringify(change.before) === JSON.stringify(change.after)) return;
      await recordPlatformAudit(
        { actor: admin, action: "registration.legal_changed", entityType: "PlatformSettings", entityId: "platform", reason: cleanReason, ...change },
        tx,
      );
    }),
  );
}

/** Tetto di aziende nuove al giorno da registrazione (freno di emergenza). */
export async function saveRegistrationCap(admin: PlatformAdminActor, dailyCap: number, reason: string): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await limitActions(admin);
  await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const change = await writeRegistrationSettings({ registrationDailyCap: dailyCap }, tx);
      if (JSON.stringify(change.before) === JSON.stringify(change.after)) return;
      await recordPlatformAudit(
        { actor: admin, action: "registration.cap_changed", entityType: "PlatformSettings", entityId: "platform", reason: cleanReason, ...change },
        tx,
      );
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Codice a due passaggi dei membri di un'azienda (TOTP facoltativo per tutti): elenco e azzeramento.
// ---------------------------------------------------------------------------------------------

/** Membri attivi dell'azienda con il TOTP confermato. */
export async function listTotpMembers(admin: PlatformAdminActor, organizationId: string): Promise<TotpMemberRow[]> {
  return asPlatform(admin, (repo) => repo.listTotpMembers(organizationId));
}

/**
 * Azzera il TOTP di un membro che ha perso telefono e codici. Tutto o niente in una transazione su
 * `platformDb`: cancella `UserTotp` (i codici in cascata), chiude le sessioni con `passwordChangedAt` e
 * scrive il registro di piattaforma. Dopo il commit, best effort come le altre azioni del pannello, la
 * riga nel registro dell'azienda (senza `userId`: l'operatore non e' un suo utente, il nome sta in
 * `after.operatorName`) e l'email all'interessato. Un amministratore della piattaforma non si azzera
 * da qui (solo lo script): vale anche per chi agisce su se stesso.
 */
export async function resetUserTotp(
  admin: PlatformAdminActor,
  organizationId: string,
  userId: string,
  reason: string,
): Promise<void> {
  const cleanReason = reasonSchema.parse(reason);
  await limitActions(admin);
  const target = await asPlatform(admin, (repo) =>
    repo.inTransaction(async (tx) => {
      const found = await repo.findTotpResetTarget(organizationId, userId, tx);
      if (!found) throw new Error("L'utente non è un membro attivo di questa azienda");
      if (found.isPlatformAdmin) {
        throw new Error("Un amministratore della piattaforma non si azzera da qui: usa lo script platform:admin reset-totp");
      }
      if (!found.hasConfirmedTotp) throw new Error("L'utente non ha il codice a due passaggi attivo");
      if (!(await deleteConfirmedTotp(userId, new Date(), tx))) throw new Error("L'utente non ha il codice a due passaggi attivo");
      await recordPlatformAudit(
        { actor: admin, action: "totp.reset", organizationId, entityType: "User", entityId: userId, reason: cleanReason, after: { email: found.email } },
        tx,
      );
      return found;
    }),
  );
  try {
    await withOrganization(organizationId, () =>
      writeAuditLog({
        userId: null, // l'operatore non e' un utente del cliente: il suo nome sta in `after`
        action: "totp.reset",
        entityType: "User",
        entityId: userId,
        channel: "support",
        after: { operatorName: admin.name, reason: cleanReason },
      }),
    );
  } catch (error) {
    // Best effort: la riga di piattaforma c'e' gia' e l'email deve partire comunque. Solo il nome dell'errore, mai il messaggio.
    console.error("[platform] riga del registro dell'azienda non scritta per totp.reset:", error instanceof Error ? error.name : "errore");
  }
  await sendSecurityNotice(target.id, "totp_reset");
}
