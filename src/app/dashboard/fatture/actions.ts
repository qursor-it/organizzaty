"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  archiveInvoice,
  changeInvoiceStatus,
  createInvoice,
  createInvoiceFromQuote,
  duplicateInvoice,
  linkQuoteToInvoice,
  updateInvoice,
} from "@/modules/invoices/invoice.service";
import {
  markInvoicePaidWithPayment,
  registerInvoicePayment,
} from "@/modules/payments/payment.service";
import { readTaxSetAside } from "./tax-set-aside-form-data";

export interface InvoiceFormState {
  error?: string;
  success?: string;
}

// Le note sono di norma un documento collaborativo live (Yjs + Hocuspocus,
// vedi RichField in invoice-form.tsx): in modalità "update" con sidecar/WS
// raggiungibile il form non porta "notes", e readCollabField lo lascia
// undefined (Prisma lo ignora, il sidecar resta l'unica fonte di verità). In
// modalità "create" (sempre editor classico) o "update" in fallback (WS non
// raggiungibile, vedi collab-editor.tsx) il campo arriva davvero col form e
// va scritto — per questo si legge sempre con readCollabField, senza più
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
    issueDate: String(formData.get("issueDate") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
    notes: readCollabField(formData, "notes"),
    discountAmount: String(formData.get("discountAmount") ?? "0"),
    taxRate: String(formData.get("taxRate") ?? ""),
    contributoPrevidenzialeRate: String(
      formData.get("contributoPrevidenzialeRate") ?? "",
    ),
    marcaDaBolloApplied: formData.get("marcaDaBolloApplied") ? "true" : "false",
    expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    lines,
  };
}

export async function createInvoiceAction(
  _prev: InvoiceFormState,
  formData: FormData,
): Promise<InvoiceFormState> {
  let newId: string;
  try {
    const actor = await requireUser();
    const created = await createInvoice(actor, buildPayload(formData));
    newId = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/fatture/${newId}`);
}

export async function updateInvoiceAction(
  _prev: InvoiceFormState,
  formData: FormData,
): Promise<InvoiceFormState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateInvoice(actor, id, buildPayload(formData));
    return { success: "Fattura salvata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function changeInvoiceStatusAction(
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await changeInvoiceStatus(actor, id, {
    status: String(formData.get("status") ?? ""),
  });
  // Nessuna revalidatePath: StatusAutoSelect fa già router.refresh() al successo.
}

export async function archiveInvoiceAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveInvoice(actor, String(formData.get("id") ?? ""));
  revalidatePath("/dashboard/fatture");
}

/**
 * Duplica una fattura (menu riga lista, kebab della scheda). Ritorna l'id
 * della copia: la scheda ci naviga subito, la lista lo usa per "Apri" nel toast.
 */
export async function duplicateInvoiceAction(
  id: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const actor = await requireUser();
    const copy = await duplicateInvoice(actor, id);
    revalidatePath("/dashboard/fatture");
    return { ok: true, id: copy.id };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function createInvoiceFromQuoteAction(
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  const quoteId = String(formData.get("quoteId") ?? "");
  const created = await createInvoiceFromQuote(actor, quoteId);
  // Il service porta il preventivo a "invoiced", ma la redirect da sola non
  // svuota la Router Cache client (staleTimes.dynamic, 30s): tornando al
  // preventivo da un link interno si rivedrebbe "Accettato" con "Crea fattura"
  // ancora cliccabile. Vanno invalidate le pagine che mostrano quel dato, e
  // prima della redirect (lancia: ciò che segue non girerebbe).
  revalidatePath(`/dashboard/preventivi/${quoteId}`);
  revalidatePath("/dashboard/preventivi");
  revalidatePath("/dashboard/fatture");
  redirect(`/dashboard/fatture/${created.id}`);
}

export interface LinkQuoteState {
  error?: string;
  success?: string;
}

/** Collega un preventivo accettato a una fattura già esistente. Da usare con useFormAction. */
export async function linkQuoteToInvoiceAction(
  _prev: LinkQuoteState,
  formData: FormData,
): Promise<LinkQuoteState> {
  try {
    const actor = await requireUser();
    const invoiceId = String(formData.get("invoiceId") ?? "");
    const quoteId = String(formData.get("quoteId") ?? "");
    await linkQuoteToInvoice(actor, invoiceId, quoteId);
    return { success: "Preventivo collegato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export interface MarkPaidState {
  error?: string;
  success?: string;
}

export async function markInvoicePaidWithPaymentAction(
  _prev: MarkPaidState,
  formData: FormData,
): Promise<MarkPaidState> {
  try {
    const actor = await requireUser();
    await markInvoicePaidWithPayment(actor, String(formData.get("id") ?? ""), {
      createPayment: formData.get("createPayment") === "1",
      toAccountId: String(formData.get("toAccountId") ?? ""),
      ...readTaxSetAside(formData),
    });
    return { success: "Fattura segnata come pagata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export interface InvoicePaymentState {
  error?: string;
  success?: string;
}

/**
 * Registra un incasso (anche parziale) sulla fattura: acconti e saldi senza
 * passare dalla pagina Incassi. Le regole (sempre ricevuto, cliente e progetto
 * dalla fattura, niente oltre il residuo) stanno nel service.
 */
export async function registerInvoicePaymentAction(
  _prev: InvoicePaymentState,
  formData: FormData,
): Promise<InvoicePaymentState> {
  try {
    const actor = await requireUser();
    await registerInvoicePayment(actor, String(formData.get("invoiceId") ?? ""), {
      amount: String(formData.get("amount") ?? ""),
      method: String(formData.get("method") ?? "bank_transfer"),
      toAccountId: String(formData.get("toAccountId") ?? ""),
      paymentDate: String(formData.get("paymentDate") ?? ""),
      notes: String(formData.get("notes") ?? ""),
      ...readTaxSetAside(formData),
    });
    return { success: "Incasso registrato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
