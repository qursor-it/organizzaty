"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { clientIpFromHeaders } from "@/lib/auth/authorize";
import { moduleKeySchema } from "@/lib/access-control/modules";
import { regenerateRecoveryCodes } from "@/modules/totp/totp.service";
import type { OrganizationOverridesInput } from "@/modules/subscriptions/subscription.schema";
import {
  activateOrganization,
  changePlan,
  extendTrial,
  reactivateOrganization,
  saveRegistrationCap,
  saveRegistrationLegal,
  savePlan,
  savePlatformSettings,
  setRegistrationSwitch,
  setOrganizationLimits,
  setSubscriptionNote,
  setSupportAccessEnabled,
  suspendOrganization,
} from "./platform.service";
import { cancelOrganizationDeletionByPlatform, startOrganizationDeletionByPlatform } from "@/modules/org-deletion/org-deletion.service";
import { formatDateTime } from "@/app/piattaforma/_components/labels";
import { decimalField } from "./platform.form";

/**
 * Azioni server della scheda dell'azienda. L'amministratore viene sempre da `requirePlatformAdmin()`:
 * dal client non arriva mai un id utente. La validazione dei valori e' qui e nel servizio.
 */

export interface PlatformActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const idSchema = z.string().min(1).max(100);
const GIB = 1024 ** 3;

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function messageOf(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Valori non validi";
  return error instanceof Error ? error.message : "Operazione non riuscita";
}

/** Un limite del form: casella "nessun limite", altrimenti un intero >= 0, oppure vuoto = come la fascia. */
function limitField(formData: FormData, key: string, scale: number): number | null | "unlimited" {
  if (formData.get(`${key}Unlimited`) === "on") return "unlimited";
  const raw = text(formData, key).trim();
  if (raw === "") return null;
  if (!/^\d{1,12}$/.test(raw)) throw new Error("I limiti sono numeri interi, oppure \"nessun limite\"");
  return Number(raw) * scale;
}

async function run(
  formData: FormData,
  body: (admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, organizationId: string) => Promise<string>,
): Promise<PlatformActionState> {
  const admin = await requirePlatformAdmin();
  try {
    const organizationId = idSchema.parse(text(formData, "organizationId"));
    const message = await body(admin, organizationId);
    revalidatePath(`/piattaforma/aziende/${organizationId}`);
    revalidatePath("/piattaforma");
    return { ok: true, message };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

export async function changePlanAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    await changePlan(admin, id, text(formData, "planKey"));
    return "Fascia cambiata";
  });
}

export async function extendTrialAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    await extendTrial(admin, id, { days: Number(text(formData, "days")) }, text(formData, "reason"));
    return "Prova prorogata";
  });
}

export async function activateOrganizationAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    const raw = text(formData, "periodEndsAt").trim();
    let periodEndsAt: Date | null = null;
    if (raw !== "") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("Data non valida");
      periodEndsAt = new Date(`${raw}T23:59:59.000Z`);
      if (Number.isNaN(periodEndsAt.getTime())) throw new Error("Data non valida");
    }
    await activateOrganization(admin, id, { periodEndsAt }, text(formData, "reason"));
    return "Azienda attivata";
  });
}

/** `graceMode` = "standard" (giorni delle impostazioni) o "short" (`graceHours`, da 24 ore); il servizio ricontrolla tutto. */
export async function startOrganizationDeletionAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    const short = text(formData, "graceMode") === "short";
    const graceHours = short ? Number(text(formData, "graceHours")) : undefined;
    const { scheduledFor } = await startOrganizationDeletionByPlatform(
      admin,
      id,
      { reason: text(formData, "reason"), confirmName: text(formData, "confirmName"), graceHours },
    );
    return `Cancellazione richiesta, prevista dal ${formatDateTime(scheduledFor)}`;
  });
}

export async function cancelOrganizationDeletionAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    await cancelOrganizationDeletionByPlatform(admin, id, text(formData, "reason"));
    return "Cancellazione annullata";
  });
}

export async function suspendOrganizationAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    await suspendOrganization(admin, id, text(formData, "reason"), text(formData, "confirmName"));
    return "Azienda sospesa";
  });
}

export async function reactivateOrganizationAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    const { state } = await reactivateOrganization(admin, id, text(formData, "reason"));
    return state === "locked"
      ? "Sospensione tolta, ma la prova o il periodo erano scaduti: l'azienda resta bloccata"
      : "Azienda riattivata";
  });
}

export async function setOrganizationLimitsAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    const mode = text(formData, "modulesMode");
    let modules: OrganizationOverridesInput["modules"];
    if (mode === "all") modules = "all";
    else if (mode === "list") {
      modules = z.array(moduleKeySchema).parse(formData.getAll("modules"));
      // Una lista vuota varrebbe "come la fascia": un intento diverso da quello dichiarato.
      if (modules.length === 0) throw new Error("Scegli almeno un modulo o usa Come la fascia");
    }
    else modules = null;
    const input: OrganizationOverridesInput = {
      storageBytes: limitField(formData, "storageGb", GIB),
      users: limitField(formData, "users", 1),
      modules,
    };
    const { usersOverLimit } = await setOrganizationLimits(admin, id, input, text(formData, "reason"));
    return usersOverLimit
      ? `Limiti salvati. Attenzione: ci sono ${usersOverLimit.seats} utenti attivi e il limite e' ${usersOverLimit.limit} (nessuno viene tolto)`
      : "Limiti salvati";
  });
}

export async function setSubscriptionNoteAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    await setSubscriptionNote(admin, id, text(formData, "note"));
    return "Nota salvata";
  });
}

/** Interruttore dell'accesso del supporto: il valore voluto arriva dal form (`enabled` = "true" o "false"). */
export async function setSupportAccessAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return run(formData, async (admin, id) => {
    const enabled = text(formData, "enabled") === "true";
    const { revokedGrants } = await setSupportAccessEnabled(admin, id, enabled, text(formData, "reason"));
    if (enabled) return "Accesso del supporto acceso per questa azienda";
    return revokedGrants > 0
      ? "Accesso del supporto spento: il consenso dell'owner è stato revocato e le sessioni aperte cadono"
      : "Accesso del supporto spento";
  });
}

// ---------------------------------------------------------------------------------------------
// Fasce e impostazioni di piattaforma (task 10).
// ---------------------------------------------------------------------------------------------

async function runGlobal(body: (admin: Awaited<ReturnType<typeof requirePlatformAdmin>>) => Promise<string>): Promise<PlatformActionState> {
  const admin = await requirePlatformAdmin();
  try {
    const message = await body(admin);
    revalidatePath("/piattaforma/piani");
    revalidatePath("/piattaforma");
    return { ok: true, message };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

export async function savePlanAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    const planId = idSchema.parse(text(formData, "planId"));
    const storageGb = decimalField(text(formData, "storageGb"), 2, "Spazio");
    const users = decimalField(text(formData, "users"), 0, "Utenti");
    const price = decimalField(text(formData, "priceEuro"), 2, "Prezzo");
    const mode = text(formData, "modulesMode");
    const modules = mode === "all" ? "all" : z.array(moduleKeySchema).parse(formData.getAll("modules"));
    await savePlan(
      admin,
      planId,
      {
        details: { name: text(formData, "name"), priceCents: price === null ? null : Math.round(price * 100) },
        limits: {
          storageLimitBytes: storageGb === null ? null : Math.round(storageGb * GIB),
          userLimit: users,
        },
        modules: { modules },
      },
      text(formData, "reason"),
    );
    return "Fascia salvata: vale subito per tutte le aziende";
  });
}

export async function savePlatformSettingsAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    const trialDays = decimalField(text(formData, "trialDays"), 0, "Giorni di prova");
    const lockedDeleteDays = decimalField(text(formData, "lockedDeleteDays"), 0, "Giorni di blocco");
    if (trialDays === null || lockedDeleteDays === null) throw new Error("Compila tutti i campi");
    await savePlatformSettings(
      admin,
      { trialDays, lockedDeleteDays, defaultPlanKey: text(formData, "defaultPlanKey") },
      text(formData, "reason"),
    );
    return "Impostazioni salvate: valgono subito per tutte le aziende";
  });
}

/**
 * Cancellazioni (C2): o i numeri (`deletionGraceDays`, `legalAcceptanceRetentionMonths`) o un interruttore
 * (`switch` = "deletionRunEnabled" | "autoDeleteLocked" | "importEnabled", `enabled` = "true" | "false"), sempre con il motivo.
 */
export async function saveDeletionSettingsAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    const sw = text(formData, "switch");
    if (sw) {
      if (sw !== "deletionRunEnabled" && sw !== "autoDeleteLocked" && sw !== "importEnabled") throw new Error("Interruttore sconosciuto");
      const enabled = text(formData, "enabled") === "true";
      await savePlatformSettings(admin, { [sw]: enabled }, text(formData, "reason"));
      if (sw === "importEnabled") return enabled ? "Importazione accesa" : "Importazione spenta";
      return enabled ? "Acceso: vale dal prossimo giro" : "Spento: i lotti si fermano entro il successivo";
    }
    const deletionGraceDays = decimalField(text(formData, "deletionGraceDays"), 0, "Giorni di ripensamento");
    const months = decimalField(text(formData, "legalAcceptanceRetentionMonths"), 0, "Mesi di conservazione");
    if (deletionGraceDays === null || months === null) throw new Error("Compila tutti i campi");
    await savePlatformSettings(admin, { deletionGraceDays, legalAcceptanceRetentionMonths: months }, text(formData, "reason"));
    return "Impostazioni delle cancellazioni salvate";
  });
}

// ---------------------------------------------------------------------------------------------
// Registrazione aperta (C1): interruttori, testi legali e tetto giornaliero.
// ---------------------------------------------------------------------------------------------

/** `kind` = "email", `enabled` = "true" o "false". */
export async function setRegistrationSwitchAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    const kind = text(formData, "kind");
    if (kind !== "email") throw new Error("Interruttore sconosciuto");
    const enabled = text(formData, "enabled") === "true";
    await setRegistrationSwitch(admin, kind, enabled, text(formData, "reason"));
    return enabled ? "Registrazione con email aperta" : "Registrazione con email chiusa";
  });
}

export async function saveRegistrationLegalAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    await saveRegistrationLegal(
      admin,
      {
        termsUrl: text(formData, "termsUrl"),
        termsVersion: text(formData, "termsVersion"),
        privacyUrl: text(formData, "privacyUrl"),
        privacyVersion: text(formData, "privacyVersion"),
      },
      text(formData, "reason"),
    );
    return "Testi legali salvati";
  });
}

export async function saveRegistrationCapAction(_prev: PlatformActionState, formData: FormData): Promise<PlatformActionState> {
  return runGlobal(async (admin) => {
    const cap = decimalField(text(formData, "registrationDailyCap"), 0, "Tetto giornaliero");
    if (cap === null) throw new Error("Indica il tetto giornaliero");
    await saveRegistrationCap(admin, cap, text(formData, "reason"));
    return "Tetto giornaliero salvato";
  });
}

// ---------------------------------------------------------------------------------------------
// Sicurezza dell'amministratore: rigenerazione dei codici di recupero.
// ---------------------------------------------------------------------------------------------

export interface RegenerateCodesState {
  error?: string;
  /** Presenti solo subito dopo la rigenerazione: si mostrano una volta e non si rileggono. */
  recoveryCodes?: string[];
}

const REGENERATE_ERROR = "Codice non valido o troppi tentativi";

/** Solo `admin.id` della sessione: dal client arriva soltanto il codice a 6 cifre. */
export async function regenerateRecoveryCodesAction(
  _prev: RegenerateCodesState,
  formData: FormData,
): Promise<RegenerateCodesState> {
  const admin = await requirePlatformAdmin();
  try {
    const recoveryCodes = await regenerateRecoveryCodes(
      admin.id,
      { code: text(formData, "code") },
      { ip: await clientIpFromHeaders() },
    );
    return { recoveryCodes };
  } catch {
    // Codice errato e blocco per troppi tentativi: lo stesso messaggio.
    return { error: REGENERATE_ERROR };
  }
}
