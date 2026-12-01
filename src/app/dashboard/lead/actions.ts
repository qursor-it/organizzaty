"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  addLeadContact,
  changeLeadStatus,
  convertLead,
  createLead,
  deleteLead,
  removeLeadContact,
  updateLead,
} from "@/modules/leads/lead.service";

export interface LeadFormState {
  error?: string;
  success?: string;
}

const CREATE_LEAD_FIELDS = [
  "name",
  "companyName",
  "email",
  "phone",
  "source",
  "estimatedValue",
  "notes",
] as const;

// In modifica le note sono di norma un documento collaborativo live (Yjs +
// Hocuspocus, vedi RichField in lead-form.tsx): in quel caso il form non
// porta alcun campo "notes". Escluso qui dai campi "sempre presenti"
// (buildData) e gestito a parte con readCollabField, che lo include SOLO se
// il form lo porta davvero (fallback offline, vedi collab-editor.tsx) —
// altrimenti sovrascriverebbe con un valore stantio la colonna Lead.notes che
// il sidecar persiste in autonomia.
const UPDATE_LEAD_FIELDS = CREATE_LEAD_FIELDS.filter((f) => f !== "notes");

function buildData(
  formData: FormData,
  fields: readonly string[],
): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of fields) data[f] = String(formData.get(f) ?? "");
  return data;
}

export async function createLeadAction(
  _prev: LeadFormState,
  formData: FormData,
): Promise<LeadFormState> {
  let newId: string;
  try {
    const actor = await requireUser();
    const contacts = JSON.parse(String(formData.get("contacts") ?? "[]"));
    const created = await createLead(actor, {
      ...buildData(formData, CREATE_LEAD_FIELDS),
      contacts,
    });
    newId = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/lead/${newId}`);
}

export async function updateLeadAction(
  _prev: LeadFormState,
  formData: FormData,
): Promise<LeadFormState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateLead(actor, id, {
      ...buildData(formData, UPDATE_LEAD_FIELDS),
      notes: readCollabField(formData, "notes"),
      expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    });
    return { success: "Lead salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function changeLeadStatusAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await changeLeadStatus(actor, id, {
    status: String(formData.get("status") ?? ""),
  });
  // Nessuna revalidatePath: StatusAutoSelect fa già router.refresh() al successo.
}

export async function convertLeadAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const { client } = await convertLead(actor, String(formData.get("id") ?? ""));
  redirect(`/dashboard/clienti/${client.id}`);
}

export async function deleteLeadAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await deleteLead(actor, id);
  revalidatePath("/dashboard/lead");
  revalidatePath(`/dashboard/lead/${id}`);
}

export async function addLeadContactAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const leadId = String(formData.get("leadId") ?? "");
  await addLeadContact(actor, leadId, {
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    role: String(formData.get("role") ?? ""),
    email: String(formData.get("email") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    isPrimary: formData.get("isPrimary") ? "true" : "false",
  });
  revalidatePath(`/dashboard/lead/${leadId}`);
}

export async function removeLeadContactAction(
  leadId: string,
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await removeLeadContact(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
