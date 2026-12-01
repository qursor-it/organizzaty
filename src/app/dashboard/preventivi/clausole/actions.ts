"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  archiveQuoteClauseTemplate,
  createQuoteClauseTemplate,
  listQuoteClauseTemplates,
  updateQuoteClauseTemplate,
} from "@/modules/quotes/quote.service";
import { nextClausePosition, reorderPositions } from "./clause-utils";

export interface ClauseTemplateState {
  error?: string;
  success?: string;
}

// Nessuna revalidatePath in queste action: il chiamante (useFormAction nel
// dialog, startTransition + router.refresh nel menu di riga) ricarica già i
// dati al successo — stessa scelta di costi-fissi/actions.ts, spiegata in
// use-form-action.ts.

export async function createClauseTemplateAction(
  _prev: ClauseTemplateState,
  formData: FormData,
): Promise<ClauseTemplateState> {
  try {
    const actor = await requireUser();
    // La nuova clausola va in fondo alla libreria: lo schema la metterebbe
    // altrimenti a position 0, cioè in cima.
    const existing = await listQuoteClauseTemplates(actor);
    await createQuoteClauseTemplate(actor, {
      title: String(formData.get("title") ?? ""),
      bodyHtml: String(formData.get("bodyHtml") ?? ""),
      isActive: String(formData.get("isActive") ?? "true"),
      position: nextClausePosition(existing),
    });
    return { success: "Clausola creata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Aggiornamento parziale: si inviano solo i campi presenti nel FormData, così
 * la stessa action serve sia il dialog di modifica (titolo + testo + stato) sia
 * il toggle Attiva/Disattiva del menu di riga, che manda solo `isActive`.
 * Lo schema del modulo è `.partial()`, i campi assenti restano intoccati.
 */
export async function updateClauseTemplateAction(
  _prev: ClauseTemplateState,
  formData: FormData,
): Promise<ClauseTemplateState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    const input: Record<string, unknown> = {};
    if (formData.has("title")) input.title = String(formData.get("title") ?? "");
    if (formData.has("bodyHtml")) {
      input.bodyHtml = String(formData.get("bodyHtml") ?? "");
    }
    // "true"/"false" come stringhe: è la coppia che lo schema accetta dai form.
    if (formData.has("isActive")) {
      input.isActive = String(formData.get("isActive"));
    }
    await updateQuoteClauseTemplate(actor, id, input);
    return { success: "Clausola salvata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveClauseTemplateAction(
  _prev: ClauseTemplateState,
  formData: FormData,
): Promise<ClauseTemplateState> {
  try {
    const actor = await requireUser();
    await archiveQuoteClauseTemplate(actor, String(formData.get("id") ?? ""));
    return { success: "Clausola archiviata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/**
 * Sposta una clausola di una posizione. L'ordine si rilegge dal server e non si
 * accetta dal client: una lista stale nella pagina aperta da un po'
 * rimescolerebbe la libreria altrui.
 */
export async function moveClauseTemplateAction(
  id: string,
  direction: "up" | "down",
): Promise<ClauseTemplateState> {
  try {
    const actor = await requireUser();
    const items = await listQuoteClauseTemplates(actor);
    const updates = reorderPositions(items, id, direction);
    // Aggiornamenti in sequenza: ognuno scrive il suo AuditLog e sono al
    // massimo quanti le clausole della libreria, che è una lista corta.
    for (const update of updates) {
      await updateQuoteClauseTemplate(actor, update.id, {
        position: update.position,
      });
    }
    return { success: "Ordine aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
