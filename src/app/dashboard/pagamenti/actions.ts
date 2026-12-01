"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readTaxSetAside } from "../fatture/tax-set-aside-form-data";
import {
  archivePayment,
  createPayment,
  receiveExpectedPayment,
  updatePayment,
} from "@/modules/payments/payment.service";

export interface PaymentState {
  error?: string;
  success?: string;
}

export async function createPaymentAction(
  _prev: PaymentState,
  formData: FormData,
): Promise<PaymentState> {
  try {
    const actor = await requireUser();
    // Un incasso registrato è sempre già ricevuto: genera il movimento in
    // entrata sul conto indicato.
    await createPayment(actor, {
      clientId: String(formData.get("clientId") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      method: String(formData.get("method") ?? "bank_transfer"),
      status: "received",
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

export async function updatePaymentAction(
  _prev: PaymentState,
  formData: FormData,
): Promise<PaymentState> {
  try {
    const actor = await requireUser();
    await updatePayment(actor, String(formData.get("id") ?? ""), {
      clientId: String(formData.get("clientId") ?? ""),
      method: String(formData.get("method") ?? "bank_transfer"),
      paymentDate: String(formData.get("paymentDate") ?? ""),
      notes: String(formData.get("notes") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    });
    return { success: "Incasso aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archivePaymentAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archivePayment(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}

/**
 * Conferma di un incasso atteso (scheda fattura): diventa ricevuto sul conto
 * scelto. Le regole — stesso incasso, movimento, niente oltre il residuo —
 * stanno nel service.
 */
export async function receiveExpectedPaymentAction(
  _prev: PaymentState,
  formData: FormData,
): Promise<PaymentState> {
  try {
    const actor = await requireUser();
    await receiveExpectedPayment(actor, String(formData.get("id") ?? ""), {
      toAccountId: String(formData.get("toAccountId") ?? ""),
      paymentDate: String(formData.get("paymentDate") ?? ""),
      ...readTaxSetAside(formData),
    });
    return { success: "Incasso segnato come ricevuto" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
