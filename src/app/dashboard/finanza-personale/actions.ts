"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createPersonalClient,
  createPersonalInvoice,
  createPersonalTaxPayment,
  deletePersonalClient,
  deletePersonalInvoice,
  deletePersonalTaxPayment,
  setPersonalInvoiceStatus,
  updatePersonalAccounts,
  updatePersonalClient,
  updatePersonalInvoice,
  updatePersonalTaxRates,
} from "@/modules/personal-finance/personal-finance.service";

export interface PfState {
  error?: string;
  success?: string;
}

/** Crea al volo un cliente personale (dal combobox della fattura): ritorna id+nome. */
export async function createPersonalClientInlineAction(
  name: string,
): Promise<{ client?: { id: string; name: string }; error?: string }> {
  try {
    const actor = await requireUser();
    const client = await createPersonalClient(actor, { name });
    return { client: { id: client.id, name: client.name } };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function createPersonalInvoiceAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    await createPersonalInvoice(actor, {
      personalClientId: String(formData.get("personalClientId") ?? ""),
      number: String(formData.get("number") ?? ""),
      issueDate: String(formData.get("issueDate") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      currency: "EUR",
      toAccountId: String(formData.get("toAccountId") ?? ""),
      taxPercent: String(formData.get("taxPercent") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Fattura creata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updatePersonalInvoiceAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    // Conto e percentuale: il form li omette del tutto quando la fattura è
    // incassata (vedi invoice-row.tsx), quindi qui restano assenti e non
    // toccano il guard del service che le blocca su una fattura paid.
    const toAccountId = String(formData.get("toAccountId") ?? "");
    const taxPercent = String(formData.get("taxPercent") ?? "");
    await updatePersonalInvoice(actor, String(formData.get("id") ?? ""), {
      personalClientId: String(formData.get("personalClientId") ?? ""),
      number: String(formData.get("number") ?? ""),
      issueDate: String(formData.get("issueDate") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      notes: String(formData.get("notes") ?? ""),
      ...(toAccountId ? { toAccountId } : {}),
      ...(taxPercent !== "" ? { taxPercent } : {}),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Fattura aggiornata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Cambio stato (issued↔paid→cancelled). Verso `paid` accetta la data incasso. */
export async function setPersonalInvoiceStatusAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    await setPersonalInvoiceStatus(actor, String(formData.get("id") ?? ""), {
      status: String(formData.get("status") ?? ""),
      paidAt: String(formData.get("paidAt") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Stato aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Eliminazione soft (per ConfirmDeleteButton: void, id nel form). */
export async function deletePersonalInvoiceAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deletePersonalInvoice(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
}

export async function createPersonalClientAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    await createPersonalClient(actor, {
      name: String(formData.get("name") ?? ""),
      vatOrTaxCode: String(formData.get("vatOrTaxCode") ?? ""),
      email: String(formData.get("email") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Cliente creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updatePersonalClientAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    await updatePersonalClient(actor, String(formData.get("id") ?? ""), {
      name: String(formData.get("name") ?? ""),
      vatOrTaxCode: String(formData.get("vatOrTaxCode") ?? ""),
      email: String(formData.get("email") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Cliente aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deletePersonalClientAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deletePersonalClient(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
}

export async function createPersonalTaxPaymentAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    await createPersonalTaxPayment(actor, {
      amount: String(formData.get("amount") ?? ""),
      currency: "EUR",
      paidAt: String(formData.get("paidAt") ?? ""),
      note: String(formData.get("note") ?? ""),
    });
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Versamento registrato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deletePersonalTaxPaymentAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deletePersonalTaxPayment(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
}

/**
 * Sceglie i 2 slot conto AZIENDALI (principale/tasse) tra quelli selezionabili. Il Select Radix non ammette value "": il sentinel
 * "__none__" (nessun conto) viene tradotto in "" così lo schema lo azzera a null.
 */
export async function updatePersonalAccountsAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    const val = (name: string) => {
      const raw = String(formData.get(name) ?? "");
      return raw === "__none__" ? "" : raw;
    };
    // Solo i campi che il form rende: in modalità azienda gli slot aziendali
    // non ci sono, e un campo assente ("" = azzera) cancellerebbe la scelta salvata.
    const data: Record<string, string> = {};
    for (const name of ["companyMainAccountId", "companyTaxAccountId"]) {
      if (formData.has(name)) data[name] = val(name);
    }
    await updatePersonalAccounts(actor, data);
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Conti aggiornati" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

/** Aggiorna le percentuali di accantonamento (una o entrambe). */
export async function updateTaxRatesAction(
  _prev: PfState,
  formData: FormData,
): Promise<PfState> {
  try {
    const actor = await requireUser();
    // Solo i campi resi: in modalità azienda la percentuale aziendale non c'è
    // e deve restare com'è (il service ignora un campo assente).
    const data: Record<string, string> = {};
    for (const name of ["personalTaxRate", "companyTaxRate"]) {
      if (formData.has(name)) data[name] = String(formData.get(name) ?? "");
    }
    await updatePersonalTaxRates(actor, data);
    // Nessuna revalidatePath: il chiamante (useFormAction/ConfirmDeleteButton) fa già router.refresh().
    return { success: "Percentuali aggiornate" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
