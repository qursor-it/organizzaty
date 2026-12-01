"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createEmailAccount,
  createLeadFromEmail,
  deleteEmailAccount,
  getEmailDetail,
  linkEmail,
  testConnection,
  updateEmailAccount,
  syncEmailAccount,
  syncMyAccounts,
  forceResync,
  sendEmail,
  retryEmailMatch,
  retryAllUnmatched,
} from "@/modules/email-accounts/email-account.service";
import type {
  EmailDetail,
  LinkEmailResult,
} from "@/modules/email-accounts/email-account.types";

export interface EmailAccountState {
  error?: string;
  success?: string;
  testResult?: { imap: boolean; smtp: boolean; error?: string };
}

export async function createEmailAccountAction(
  _prev: EmailAccountState,
  formData: FormData,
): Promise<EmailAccountState> {
  try {
    const actor = await requireUser();
    await createEmailAccount(actor, {
      label: formData.get("label") as string,
      emailAddress: formData.get("emailAddress") as string,
      password: formData.get("password") as string,
      imapHost: (formData.get("imapHost") as string) || "imaps.aruba.it",
      imapPort: Number(formData.get("imapPort")) || 993,
      smtpHost: (formData.get("smtpHost") as string) || "smtps.aruba.it",
      smtpPort: Number(formData.get("smtpPort")) || 465,
    });
    return { success: "Account email aggiunto" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateEmailAccountAction(
  _prev: EmailAccountState,
  formData: FormData,
): Promise<EmailAccountState> {
  try {
    const actor = await requireUser();
    const id = formData.get("id") as string;
    const data: Record<string, unknown> = {};

    const label = formData.get("label") as string;
    if (label) data.label = label;
    const password = formData.get("password") as string;
    if (password) data.password = password;
    const imapHost = formData.get("imapHost") as string;
    if (imapHost) data.imapHost = imapHost;
    const imapPort = formData.get("imapPort") as string;
    if (imapPort) data.imapPort = Number(imapPort);
    const smtpHost = formData.get("smtpHost") as string;
    if (smtpHost) data.smtpHost = smtpHost;
    const smtpPort = formData.get("smtpPort") as string;
    if (smtpPort) data.smtpPort = Number(smtpPort);

    data.syncEnabled = formData.get("syncEnabled") === "on";

    await updateEmailAccount(actor, id, data);
    return { success: "Account email aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteEmailAccountAction(
  id: string,
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    await deleteEmailAccount(actor, id);
    return { success: "Account email rimosso" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function testConnectionAction(
  id: string,
): Promise<EmailAccountState> {
  try {
    const actor = await requireUser();
    const result = await testConnection(actor, id);
    return { testResult: result };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function syncEmailAccountAction(
  id: string,
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    const result = await syncEmailAccount(actor, id);
    let msg = `Sincronizzazione completata: ${result.newEmails} nuove email (${result.matched} collegate, ${result.unmatched} non collegate)`;
    if (result.errors.length > 0) {
      msg += `. ${result.errors.length} errori: ${result.errors.slice(0, 3).join("; ")}`;
    }
    return { success: msg };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function forceResyncAction(
  id: string,
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    const result = await forceResync(actor, id);
    let msg = `Risincronizzazione completa: ${result.newEmails} email scaricate (${result.matched} collegate, ${result.unmatched} non collegate)`;
    if (result.errors.length > 0) {
      msg += `. ${result.errors.length} errori: ${result.errors.slice(0, 3).join("; ")}`;
    }
    return { success: msg };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
export async function retryEmailMatchAction(
  communicationId: string,
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    const match = await retryEmailMatch(actor, communicationId);
    if (!match) return { error: "Ancora nessun cliente o lead con questo indirizzo" };
    return { success: "Email collegata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function retryAllUnmatchedAction(): Promise<{
  error?: string;
  success?: string;
}> {
  try {
    const actor = await requireUser();
    const { scanned, matched } = await retryAllUnmatched(actor);
    return {
      success: `Match riprovato su ${scanned} email: ${matched} collegate`,
    };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function sendEmailAction(
  _prev: EmailAccountState,
  formData: FormData,
): Promise<EmailAccountState> {
  try {
    const actor = await requireUser();
    await sendEmail(actor, {
      emailAccountId: formData.get("emailAccountId") as string,
      to: formData.get("to") as string,
      subject: formData.get("subject") as string,
      body: formData.get("body") as string,
      clientId: (formData.get("clientId") as string) || undefined,
      leadId: (formData.get("leadId") as string) || undefined,
    });
    return { success: "Email inviata" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function getEmailAction(
  id: string,
): Promise<{ email?: EmailDetail; error?: string }> {
  try {
    const actor = await requireUser();
    return { email: await getEmailDetail(actor, id) };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

function linkMessage(result: LinkEmailResult): string {
  if (!result.entityName) return "Email scollegata";
  const what =
    result.linked > 1
      ? `${result.linked} email collegate a ${result.entityName}`
      : `Email collegata a ${result.entityName}`;
  return result.contactAdded ? `${what}. Indirizzo aggiunto ai contatti` : what;
}

export async function linkEmailAction(
  id: string,
  target: { clientId?: string; leadId?: string },
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    return { success: linkMessage(await linkEmail(actor, id, target)) };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function createLeadFromEmailAction(
  _prev: EmailAccountState,
  formData: FormData,
): Promise<EmailAccountState> {
  try {
    const actor = await requireUser();
    const result = await createLeadFromEmail(actor, formData.get("emailId") as string, {
      companyName: formData.get("companyName"),
      name: formData.get("name") || undefined,
    });
    return { success: `Lead creato. ${linkMessage(result)}` };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function syncAllEmailAction(): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    const result = await syncMyAccounts(actor);
    if (result.accounts === 0) {
      return { error: "Nessun account con la sincronizzazione attiva" };
    }
    if (result.errors.length > 0) {
      return {
        error: `Sincronizzazione incompleta: ${result.errors.slice(0, 2).join("; ")}`,
      };
    }
    return {
      success:
        result.newEmails === 0
          ? "Nessuna email nuova"
          : `${result.newEmails} email nuove`,
    };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function setEmailSyncAction(
  id: string,
  enabled: boolean,
): Promise<{ error?: string; success?: string }> {
  try {
    const actor = await requireUser();
    await updateEmailAccount(actor, id, { syncEnabled: enabled });
    return {
      success: enabled ? "Sincronizzazione automatica attiva" : "Sincronizzazione automatica spenta",
    };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
