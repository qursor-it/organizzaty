"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/lib/action-result";
import { appUrl } from "@/lib/app-url";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import {
  removeSignature,
  setSignature,
  updateProfile,
} from "@/modules/users/user.service";
import { getSettings } from "@/modules/settings/settings.service";
import { createToken, revokeToken } from "@/modules/api-tokens/apitoken.service";

export interface ProfileState {
  error?: string;
  success?: string;
}

const PROFILE_FIELDS = [
  "firstName",
  "lastName",
  "displayName",
  "vatNumber",
  "taxCode",
  "taxRegime",
  "contributoPrevidenzialeRate",
  "invoicePrefix",
  "invoiceCurrentYear",
  "invoiceNextSequence",
  "defaultMoneyAccountId",
  "email",
  "phone",
  "website",
  "pec",
  "sdi",
  "addressLine1",
  "addressLine2",
  "city",
  "postalCode",
  "province",
  "country",
  "iban",
  "bankName",
  "logoUrl",
  "discordUserId",
  "googleCalendarEmail",
  "preferredTheme",
  "defaultDashboard",
] as const;

/**
 * I campi che appartengono all'emittente di una persona (membership): in modalità
 * azienda il form non li mostra, quindi non si leggono. Elencati ma non resi
 * invierebbero stringa vuota, e il service la leggerebbe come "non toccare"
 * solo per alcuni: meglio non inviarli affatto.
 */
const PERSONAL_BILLING_FIELDS: ReadonlySet<string> = new Set([
  "vatNumber", "taxCode", "taxRegime", "contributoPrevidenzialeRate", "invoicePrefix", "invoiceCurrentYear",
  "invoiceNextSequence", "defaultMoneyAccountId", "email", "phone", "website", "pec", "sdi", "addressLine1",
  "addressLine2", "city", "postalCode", "province", "country", "iban", "bankName", "logoUrl",
]);

export async function updateProfileAction(
  _prev: ProfileState,
  formData: FormData,
): Promise<ProfileState> {
  try {
    const actor = await requireUser();
    const data: Record<string, string> = {};
    const azienda = (await getSettings()).invoicingMode === "azienda";
    for (const field of PROFILE_FIELDS) {
      if (azienda && PERSONAL_BILLING_FIELDS.has(field)) continue;
      // La pagina ha un form per sezione: un campo che il form inviato non
      // contiene non si tocca (altrimenti salvare le preferenze svuoterebbe l'anagrafica).
      if (!formData.has(field)) continue;
      data[field] = String(formData.get(field));
    }
    await updateProfile(actor, actor.id, data);
    return { success: "Profilo aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Carica la firma di chi è collegato. Le regole (formati, tetto, magic bytes)
 * vivono nel service: l'azione legge il file e lo passa.
 */
export async function uploadSignatureAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }
    await setSignature(actor, actor.id, {
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
    });
    revalidatePath("/dashboard/profilo");
    return { ok: true };
  } catch (error) {
    // Restituito, non lanciato: il messaggio deve arrivare al toast anche in
    // produzione (vedi ActionResult).
    return actionError(error);
  }
}

/** Toglie la firma: il file viene cancellato dallo storage. */
export async function removeSignatureAction(): Promise<void> {
  const actor = await requireUser();
  await removeSignature(actor, actor.id);
  revalidatePath("/dashboard/profilo");
}

import { logoutAction as _logoutAction } from "@/app/dashboard/_components/logout-action";
export async function logoutAction(): Promise<void> {
  return _logoutAction();
}

export interface TokenState {
  error?: string;
  token?: string;
  /** Solo per i token `mcp`: l'URL da incollare come connettore custom su claude.ai. */
  url?: string;
}

export async function createTokenAction(
  _prev: TokenState,
  formData: FormData,
): Promise<TokenState> {
  try {
    const actor = await requireUser();
    // checkbox: presente solo se selezionata.
    const kind = formData.get("soloConnettore") ? "mcp" : "api";
    const { token } = await createToken(actor, {
      name: String(formData.get("name") ?? ""),
      expiresAt: String(formData.get("expiresAt") ?? ""),
      kind,
    });
    // Nessuna revalidatePath: il chiamante (useFormAction) fa già router.refresh(),
    // che porta il token appena creato nella lista da cui si revoca.
    return kind === "mcp" ? { token, url: appUrl(`/api/mcp/k/${token}`) } : { token };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Un clic: token «solo connettore» intestato a CHI preme, e il suo URL per
 * claude.ai. Gemello di generateMcpTokenAction delle impostazioni, che invece
 * emette per il service account. La durata la valida lo schema del service.
 */
export async function generateMyMcpUrlAction(
  expiresInDays?: string,
): Promise<{ url?: string; error?: string }> {
  try {
    const actor = await requireUser();
    const { token } = await createToken(actor, {
      name: `Connettore claude.ai (${new Date().toISOString().slice(0, 10)})`,
      kind: "mcp",
      expiresInDays,
    });
    return { url: appUrl(`/api/mcp/k/${token}`) };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function revokeTokenAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await revokeToken(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: il chiamante fa già router.refresh() al successo.
}
