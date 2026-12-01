"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { appUrl } from "@/lib/app-url";
import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import { grantSupportAccess, revokeSupportAccess } from "@/modules/support/support.service";
import { changeInvoicingMode, updateCompanyNumbering } from "@/modules/invoices/invoicing-mode.service";
import { createConnectorToken, revokeMcpToken } from "@/modules/api-tokens/apitoken.service";
import { TOKEN_KIND_LEAD_FORM } from "@/lib/auth/api-token";
import { requestOrganizationDeletion } from "@/modules/org-deletion/org-deletion.service";
import {
  removeBrandLogo,
  setBrandLogo,
  updateCompanyIdentity,
  updateDisabledModules,
  updateSettings,
} from "@/modules/settings/settings.service";
import { TOGGLEABLE_MODULE_GROUPS } from "@/lib/access-control/modules";

export interface SettingsState {
  error?: string;
  success?: string;
}

/**
 * I campi delle impostazioni salvabili da questa pagina. La pagina è divisa in
 * sezioni, ognuna col suo form e il suo «Salva»: si scrive **solo ciò che il
 * form inviato contiene** (`formData.has`). Un campo assente non si tocca —
 * altrimenti salvare i Task svuoterebbe il nome del brand. Chi aggiunge un
 * campo al form lo aggiunge anche qui (o in CHECKBOXES): un campo non elencato
 * non si salva.
 */
const FIELDS = [
  "brandName",
  "brandWebsite",
  "defaultCurrency",
  "quoteNumberPrefix",
  "quoteNumberNextSequence",
  "quoteDefaultTaxRate",
  "quoteDefaultValidityDays",
  "quoteFontFamily",
  "marcaDaBolloAmount",
  "invoiceDefaultPaymentDueDays",
  "taskAutoArchiveDays",
  "taskStaleReminderDays",
  "discordWebhookUrl",
  "defaultTheme",
] as const;

/**
 * Le checkbox. Una checkbox tolta non arriva nel FormData, quindi da sola non
 * si distingue da una che il form non ha: ognuna è preceduta da un campo
 * nascosto con lo stesso nome e valore "false" (`CheckboxField`). Il nome
 * presente dice "questo form la contiene", un "on" fra i valori dice "spuntata".
 */
const CHECKBOXES = [
  "quoteNumberIncludeYear",
  "revenueGoalEnabled",
  "mcpEnabled",
  "discordEnabled",
  "discordNotifyTaskAssigned",
  "discordNotifyCalendarEvent",
  "discordNotifyCallProposalCreated",
  "discordNotifyCallProposalConfirmed",
  "discordNotifyCallProposalDeclined",
  "discordNotifyCallProposalSelected",
  "discordNotifyTaskStale",
  "discordNotifyLeadReceived",
] as const;

export async function updateSettingsAction(
  _prev: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  try {
    const actor = await requireUser();
    const data: Record<string, string> = {};
    for (const field of FIELDS) {
      if (formData.has(field)) data[field] = String(formData.get(field));
    }
    for (const field of CHECKBOXES) {
      if (formData.has(field)) data[field] = formData.getAll(field).includes("on") ? "true" : "false";
    }
    await updateSettings(actor, data);
    return { success: "Impostazioni salvate" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Carica il logo della board.
 *
 * Nessuna regola qui dentro: l'azione legge il file dal form e lo passa al
 * service, che è l'unico posto in cui vivono permesso, formati, tetto e magic
 * bytes.
 *
 * Si rivalida la sola pagina Impostazioni: le altre superfici che mostrano il
 * marchio (proposta di call, condivisione file) sono pagine pubbliche rese a
 * ogni richiesta, e i preventivi già generati non devono cambiare — una
 * versione è una fotografia, il suo logo è la copia congelata al momento.
 */
export async function uploadBrandLogoAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }
    await setBrandLogo(actor, {
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
    });
    revalidatePath("/dashboard/impostazioni");
    return { ok: true };
  } catch (error) {
    // Restituito, non lanciato: il messaggio deve arrivare al toast anche in
    // produzione (vedi ActionResult).
    return actionError(error);
  }
}

/** Rimuove il logo della board: il file viene cancellato dallo storage. */
export async function removeBrandLogoAction(): Promise<void> {
  const actor = await requireUser();
  await removeBrandLogo(actor);
  revalidatePath("/dashboard/impostazioni");
}

/** Attiva l'accesso del supporto per 72 ore (solo owner). La scadenza la fissa il server. */
export async function grantSupportAccessAction(): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    await grantSupportAccess(actor);
    revalidatePath("/dashboard/impostazioni");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

/** Revoca subito l'accesso del supporto (solo owner). */
export async function revokeSupportAccessAction(): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    await revokeSupportAccess(actor);
    revalidatePath("/dashboard/impostazioni");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export interface McpTokenState {
  /** URL completo del connettore, mostrato UNA sola volta (contiene il token). */
  url?: string;
  error?: string;
}

/**
 * Emette un token del connettore per claude.ai e ne compone l'URL.
 *
 * Il token è intestato al **service account**, non a chi preme il bottone: è
 * il punto che l'epic segnala come da risolvere, perché altrimenti claude.ai
 * agirebbe coi permessi e sotto il nome di una persona. Il permesso di farlo
 * è dell'owner (`createTokenFor`), non di chiunque amministri le impostazioni.
 *
 * L'URL torna al chiamante e **non viene salvato**: il token in chiaro non
 * esiste più da nessuna parte dopo questa risposta, esattamente come per i
 * token API del profilo.
 */
export async function generateMcpTokenAction(expiresInDays?: string): Promise<McpTokenState> {
  try {
    const actor = await requireUser();
    // Il destinatario lo decide il service (è il service account, sempre):
    // qui non c'è un id da passare, e quindi nemmeno un id da sbagliare.
    const { token } = await createConnectorToken(actor, {
      name: `Connettore claude.ai (${new Date().toISOString().slice(0, 10)})`,
      expiresInDays,
    });
    revalidatePath("/dashboard/impostazioni");
    return { url: appUrl(`/api/mcp/k/${token}`) };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Emette la chiave di un form lead (`lead_form`), da mettere nelle variabili
 * d'ambiente del server di un sito: vale solo su POST /api/v1/leads/intake.
 * Come per il connettore, intestata al service account e mostrata una volta.
 */
export async function generateLeadFormTokenAction(expiresInDays?: string): Promise<{ token?: string; error?: string }> {
  try {
    const actor = await requireUser();
    const { token } = await createConnectorToken(
      actor,
      { name: `Form sito web (${new Date().toISOString().slice(0, 10)})`, expiresInDays },
      TOKEN_KIND_LEAD_FORM,
    );
    revalidatePath("/dashboard/impostazioni");
    return { token };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function revokeLeadFormTokenAction(id: string): Promise<{ error?: string }> {
  try {
    const actor = await requireUser();
    await revokeMcpToken(actor, id, TOKEN_KIND_LEAD_FORM);
    revalidatePath("/dashboard/impostazioni");
    return {};
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function revokeMcpTokenAction(id: string): Promise<{ error?: string }> {
  try {
    const actor = await requireUser();
    await revokeMcpToken(actor, id);
    revalidatePath("/dashboard/impostazioni");
    return {};
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Campi del form dell'identità aziendale, tutti sempre inviati: "" azzera il dato
 * (lo schema li legge come null), come per i campi azzerabili delle impostazioni.
 */
const COMPANY_FIELDS = [
  "companyLegalName",
  "companyVatNumber",
  "companyTaxCode",
  "companyTaxRegime",
  "companyContributoPrevidenzialeRate",
  "companySdi",
  "companyPec",
  "companyAddressLine1",
  "companyAddressLine2",
  "companyCity",
  "companyPostalCode",
  "companyProvince",
  "companyCountry",
  "companyIban",
  "companyBankName",
  "companyDefaultMoneyAccountId",
] as const;

export async function updateCompanyIdentityAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  try {
    const actor = await requireUser();
    const data: Record<string, string> = {};
    for (const field of COMPANY_FIELDS) data[field] = String(formData.get(field) ?? "");
    // Il select del conto non ha un valore vuoto: "none" vuol dire nessun conto.
    if (data.companyDefaultMoneyAccountId === "none") data.companyDefaultMoneyAccountId = "";
    await updateCompanyIdentity(actor, data);
    revalidatePath("/dashboard/impostazioni");
    return { success: "Dati dell'azienda salvati" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Scheda «Moduli» (solo owner): il form manda i gruppi accesi (`enabled`), si
 * spengono tutti gli altri. Cambia sidebar e pagine di tutta la board.
 */
export async function updateDisabledModulesAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const enabled = new Set(formData.getAll("enabled").map(String));
    const disabledGroups = TOGGLEABLE_MODULE_GROUPS.map((g) => g.key).filter((k) => !enabled.has(k));
    await updateDisabledModules(actor, { disabledGroups });
    revalidatePath("/dashboard", "layout");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

/** Cambio di modalità: l'esito si restituisce (anche l'errore), così arriva al toast in produzione. */
export async function changeInvoicingModeAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    await changeInvoicingMode(actor, { mode: String(formData.get("mode") ?? "") });
    // La modalità cambia i form di fatture e preventivi, il profilo e la finanza personale.
    revalidatePath("/dashboard", "layout");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function updateCompanyNumberingAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    await updateCompanyNumbering(actor, {
      prefix: String(formData.get("prefix") ?? ""),
      nextSequence: String(formData.get("nextSequence") ?? ""),
    });
    revalidatePath("/dashboard/impostazioni");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}


/**
 * L'owner chiede la cancellazione dell'azienda (nome piu' password o codice). Passa anche da `/bloccato` (azienda
 * `locked`), quindi `allowLocked`. Se riesce porta a `/bloccato`; altrimenti restituisce l'errore da mostrare.
 */
export async function requestOrganizationDeletionAction(input: {
  confirmName: string;
  password?: string;
  code?: string;
}): Promise<ActionResult> {
  try {
    const actor = await requireUser({ allowLocked: true });
    await requestOrganizationDeletion(actor, input);
  } catch (error) {
    return actionError(error);
  }
  redirect("/bloccato");
}
