import type { ModuleKey } from "@/lib/access-control/modules";
import { hasFeature } from "@/lib/edition";
import * as repo from "./subscription.repository";
import { computeAccessState, type AccessState } from "./subscription.state";

/** Valore sentinella dell'override per "nessun limite" (NULL vuol dire "vale la fascia"). */
export const UNLIMITED_OVERRIDE = -1;

/** Per quanto una lettura si riusa prima di rileggere il database. */
export const ENTITLEMENTS_TTL_MS = 15_000;

type LimitSource = "plan" | "override";

export interface Entitlements {
  organizationId: string;
  planKey: string;
  planName: string;
  /** true finche' i valori della fascia sono quelli di prova del seed. */
  provisional: boolean;
  state: AccessState;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  lockedSince: Date | null;
  /** Si puo' scrivere: solo `trial` e `active`. */
  writable: boolean;
  /** `null` = nessun limite. */
  limits: { storageBytes: number | null; users: number | null };
  limitSource: { storageBytes: LimitSource; users: LimitSource };
  /** Moduli inclusi nella fascia; `null` = tutti. */
  modules: ModuleKey[] | null;
}

/** Cio' che si tiene in cache: lo stato si calcola a ogni lettura, cosi' la scadenza non ritarda. */
type CachedBase = Omit<Entitlements, "state" | "lockedSince" | "writable"> & {
  status: "trial" | "active" | "suspended" | "deleting";
};

const cache = new Map<string, { at: number; value: CachedBase }>();

/** Risposta senza fasce attive: un'azienda sola, senza limiti. */
function unlimitedEntitlements(organizationId: string): Entitlements {
  return {
    organizationId,
    planKey: "local",
    planName: "Locale",
    provisional: false,
    state: "active",
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    lockedSince: null,
    writable: true,
    limits: { storageBytes: null, users: null },
    limitSource: { storageBytes: "plan", users: "plan" },
    modules: null,
  };
}

function resolveLimit(override: number | null, planValue: number | null): { value: number | null; source: LimitSource } {
  if (override === null) return { value: planValue, source: "plan" };
  if (override === UNLIMITED_OVERRIDE) return { value: null, source: "override" };
  return { value: override, source: "override" };
}

/** `[]` = vale la fascia; `["*"]` = tutti i moduli; altrimenti l'elenco dell'override. */
function resolveModules(override: string[], planAll: boolean, planModules: ModuleKey[]): ModuleKey[] | null {
  if (override.length === 0) return planAll ? null : planModules;
  if (override.includes("*")) return null;
  return override as ModuleKey[];
}

async function load(organizationId: string): Promise<CachedBase> {
  const sub = await repo.findSubscriptionWithPlan(organizationId);
  if (!sub) {
    // Fallisce chiuso: un'azienda senza riga e' un bug di provisioning, non un'azienda libera.
    throw new Error(`Abbonamento mancante per l'azienda ${organizationId}`);
  }
  const { plan } = sub;
  const storage = resolveLimit(
    sub.storageLimitBytesOverride === null ? null : Number(sub.storageLimitBytesOverride),
    plan.storageLimitBytes === null ? null : Number(plan.storageLimitBytes),
  );
  const users = resolveLimit(sub.userLimitOverride, plan.userLimit);
  return {
    organizationId,
    planKey: plan.key,
    planName: plan.name,
    provisional: plan.provisional,
    status: sub.status,
    trialEndsAt: sub.trialEndsAt,
    currentPeriodEndsAt: sub.currentPeriodEndsAt,
    limits: { storageBytes: storage.value, users: users.value },
    limitSource: { storageBytes: storage.source, users: users.source },
    modules: resolveModules(sub.modulesOverride ?? [], plan.allModules, plan.modules as ModuleKey[]),
  };
}

/**
 * Cosa spetta a un'azienda: fascia, override, stato e limiti. Letto dal database e tenuto
 * 15 secondi in memoria; chi cambia un valore chiama `invalidateEntitlements`. Senza la funzione
 * `planLimits` risponde senza limiti e senza leggere il database: `now` si inietta nei test.
 */
export async function getEntitlements(organizationId: string, now: Date = new Date()): Promise<Entitlements> {
  if (!hasFeature("planLimits")) return unlimitedEntitlements(organizationId);

  let entry = cache.get(organizationId);
  // La cache scade con l'orologio vero: `now` serve solo a calcolare lo stato (nei test puo' essere nel futuro).
  const clock = Date.now();
  if (!entry || clock - entry.at >= ENTITLEMENTS_TTL_MS) {
    entry = { at: clock, value: await load(organizationId) };
    cache.set(organizationId, entry);
  }
  const { status, ...base } = entry.value;
  const { state, lockedSince } = computeAccessState(
    { status, trialEndsAt: base.trialEndsAt, currentPeriodEndsAt: base.currentPeriodEndsAt },
    now,
  );
  return { ...base, state, lockedSince, writable: state === "trial" || state === "active" };
}

/** Dimentica la lettura di un'azienda, o di tutte se non si dice quale. */
export function invalidateEntitlements(organizationId?: string): void {
  if (organizationId) cache.delete(organizationId);
  else cache.clear();
}

export { isModuleInPlan } from "@/lib/access-control/core";
