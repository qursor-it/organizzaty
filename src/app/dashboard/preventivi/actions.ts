"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ConflictError, messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import {
  consumeQuoteVersionRateLimit,
  createQuoteVersion,
  regenerateVersionPdf,
} from "@/modules/quotes/quote-version.service";
import { canManageQuotes } from "@/modules/quotes/quote.permissions";
import {
  archiveQuote,
  changeQuoteStatus,
  createQuote,
  duplicateQuote,
  generateQuotePdfDocument,
  updateQuote,
  updateQuoteAttribution,
  updateQuoteDocument,
} from "@/modules/quotes/quote.service";

export interface QuoteFormState {
  error?: string;
  success?: string;
}

/** Esito di un salvataggio dell'editor documento. */
export interface QuoteDocumentSaveResult {
  success?: boolean;
  /**
   * `updatedAt` fresco del preventivo: è il token di concorrenza ottimistica
   * che l'editor rimanda al salvataggio successivo (vedi `updateQuoteDocument`).
   */
  updatedAt?: string;
  error?: string;
  /**
   * Vero solo per un ConflictError: qualcun altro ha salvato nel frattempo.
   * L'editor mostra "ricarica" e NON ritenta da solo — un retry qui
   * sovrascriverebbe in silenzio il lavoro altrui.
   */
  conflict?: boolean;
  /**
   * Id assegnati dal database a fasi e clausole, con la posizione a cui sono
   * finite. L'editor manda le righe nuove senza id (non ne hanno ancora uno) e
   * le riaggancia da qui: senza, ogni salvataggio successivo le rimanderebbe
   * come nuove e il diff-sync del repository le cancellerebbe e ricreerebbe
   * ogni volta. Solo id e posizione: il contenuto resta quello del client, che
   * nel frattempo ha continuato a scrivere.
   */
  lines?: { id: string; position: number }[];
  clauses?: { id: string; position: number }[];
}

/**
 * Salvataggio del documento dall'editor (autosalvataggio). Riceve un oggetto
 * JSON e non un FormData: il payload è annidato (fasi, clausole, sezioni) e
 * serializzarlo in campi piatti non porterebbe alcun vantaggio — la
 * validazione la fa comunque Zod dentro il service.
 *
 * Nessuna `revalidatePath` in caso di successo: rigenererebbe la pagina
 * dell'editor mentre l'utente sta scrivendo. Lo stato visibile è già quello
 * locale del client.
 */
export async function updateQuoteDocumentAction(
  id: string,
  payload: unknown,
): Promise<QuoteDocumentSaveResult> {
  try {
    const actor = await requireUser();
    const updated = await updateQuoteDocument(actor, id, payload);
    return {
      success: true,
      updatedAt: updated.updatedAt.toISOString(),
      lines: updated.lines.map((l) => ({ id: l.id, position: l.position })),
      clauses: updated.clauses.map((c) => ({ id: c.id, position: c.position })),
    };
  } catch (error) {
    return {
      error: messageFromError(error),
      conflict: error instanceof ConflictError,
    };
  }
}

// notes/terms sono di norma documenti collaborativi live (Yjs + Hocuspocus,
// vedi RichField in quote-form.tsx): in modalità "update" con sidecar/WS
// raggiungibile il form non porta questi campi, e readCollabField li lascia
// undefined (Prisma li ignora, il sidecar resta l'unica fonte di verità). In
// modalità "create" (sempre editor classico) o "update" in fallback (WS non
// raggiungibile, vedi collab-editor.tsx) i campi arrivano davvero col form e
// vanno scritti — per questo si legge sempre con readCollabField, senza più
// bisogno di distinguere per `mode`.
function buildPayload(formData: FormData) {
  let lines: unknown = [];
  try {
    lines = JSON.parse(String(formData.get("lines") ?? "[]"));
  } catch {
    lines = [];
  }
  return {
    clientId: String(formData.get("clientId") ?? ""),
    projectId: String(formData.get("projectId") ?? ""),
    issuedByUserId: String(formData.get("issuedByUserId") ?? ""),
    title: String(formData.get("title") ?? ""),
    issueDate: String(formData.get("issueDate") ?? ""),
    validUntil: String(formData.get("validUntil") ?? ""),
    notes: readCollabField(formData, "notes"),
    terms: readCollabField(formData, "terms"),
    discountAmount: String(formData.get("discountAmount") ?? "0"),
    taxRate: String(formData.get("taxRate") ?? ""),
    expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    lines,
  };
}

export async function createQuoteAction(
  _prev: QuoteFormState,
  formData: FormData,
): Promise<QuoteFormState> {
  let newId: string;
  try {
    const actor = await requireUser();
    const created = await createQuote(actor, buildPayload(formData));
    newId = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/preventivi/${newId}`);
}

export async function updateQuoteAction(
  _prev: QuoteFormState,
  formData: FormData,
): Promise<QuoteFormState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateQuote(actor, id, buildPayload(formData));
    return { success: "Preventivo salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Cambia emittente e/o creatore dalla scheda del preventivo. */
export async function updateQuoteAttributionAction(
  id: string,
  payload: { issuedByUserId?: string; createdById?: string },
): Promise<{ success?: boolean; error?: string }> {
  try {
    const actor = await requireUser();
    await updateQuoteAttribution(actor, id, payload);
    revalidatePath(`/dashboard/preventivi/${id}`);
    return { success: true };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function changeQuoteStatusAction(
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await changeQuoteStatus(actor, id, {
    status: String(formData.get("status") ?? ""),
  });
  // Nessuna revalidatePath: StatusAutoSelect fa già router.refresh() al successo.
}

export async function generateQuotePdfAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await generateQuotePdfDocument(actor, id);
  revalidatePath(`/dashboard/preventivi/${id}`);
}

/** Esito delle azioni sulle versioni del documento. */
export interface QuoteVersionActionResult {
  success?: boolean;
  /** Numero della versione appena creata: la UI lo mette nel toast. */
  versionNumber?: number;
  /**
   * Messaggio d'errore già pronto per l'utente. Per una bozza incompleta è
   * l'elenco di ciò che manca (vedi `quoteVersionReadySchema`): va mostrato
   * così com'è, non sostituito da un generico "operazione non riuscita".
   */
  error?: string;
}

/**
 * Tetto alle generazioni, STESSO bucket della route API
 * (`consumeQuoteVersionRateLimit`): la UI non passa da /api/v1, e un tetto per
 * ingresso si aggirerebbe semplicemente cambiando porta. Il permesso si
 * controlla prima del tetto, come nella route — chi non può generare versioni
 * non deve poter esaurire il bucket del preventivo a danno di chi può.
 *
 * Ritorna il messaggio da mostrare, o `null` se c'è ancora posto.
 */
async function checkQuoteVersionLimit(actor: AuthUser, id: string): Promise<string | null> {
  requirePermission(canManageQuotes(actor), "Solo owner/admin");
  const limit = await consumeQuoteVersionRateLimit(actor.id, id);
  if (limit.ok) return null;
  return `Troppe generazioni di documento ravvicinate: riprova tra ${Math.ceil(
    limit.retryAfterMs / 1000,
  )} secondi.`;
}

/**
 * Congela una nuova versione del documento e ne genera il PDF.
 *
 * Restituisce l'esito invece di lanciare: il caso più frequente non è un
 * guasto ma una bozza incompleta, e l'utente deve leggerne il motivo.
 */
export async function createQuoteVersionAction(
  id: string,
): Promise<QuoteVersionActionResult> {
  try {
    const actor = await requireUser();
    const tetto = await checkQuoteVersionLimit(actor, id);
    if (tetto) return { error: tetto };
    const created = await createQuoteVersion(actor, id);
    revalidatePath(`/dashboard/preventivi/${id}`);
    return { success: true, versionNumber: created.versionNumber };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Rifà il PDF di una versione rimasta senza (generazione interrotta a metà). */
export async function regenerateVersionPdfAction(
  id: string,
  versionId: string,
): Promise<QuoteVersionActionResult> {
  try {
    const actor = await requireUser();
    const tetto = await checkQuoteVersionLimit(actor, id);
    if (tetto) return { error: tetto };
    const result = await regenerateVersionPdf(actor, id, versionId);
    revalidatePath(`/dashboard/preventivi/${id}`);
    return { success: true, versionNumber: result.versionNumber };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveQuoteAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveQuote(actor, String(formData.get("id") ?? ""));
  revalidatePath("/dashboard/preventivi");
}

/**
 * Duplica un preventivo (kebab della testata, menu della lista). Ritorna
 * l'id della copia: dalla scheda il client ci naviga subito, dalla lista lo
 * usa per l'azione "Apri" del toast.
 */
export async function duplicateQuoteAction(
  id: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const actor = await requireUser();
    const copy = await duplicateQuote(actor, id);
    return { ok: true, id: copy.id };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
