"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actionError, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { messageFromError, ValidationError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  deleteAttachment,
  uploadAttachment,
} from "@/modules/attachments/attachment.service";
import {
  addContact,
  changeClientStatus,
  createClient,
  deleteClient,
  removeContact,
  setClientLogo,
  updateClient,
} from "@/modules/clients/client.service";
import { convertClientToLead } from "@/modules/leads/lead.service";
import {
  findOrCreateTag,
  unassignTag,
  assignTag,
} from "@/modules/tags/tag.service";

export interface ClientFormState {
  error?: string;
  success?: string;
}

const CREATE_CLIENT_FIELDS = [
  "name",
  "type",
  "primaryEmail",
  "phone",
  "website",
  "vatNumber",
  "taxCode",
  "addressLine1",
  "addressLine2",
  "city",
  "postalCode",
  "province",
  "country",
  "notes",
] as const;

// In modifica le note sono di norma un documento collaborativo live (Yjs +
// Hocuspocus, vedi RichField in client-form.tsx): in quel caso il form non
// porta alcun campo "notes". Escluso qui dai campi "sempre presenti"
// (buildData) e gestito a parte con readCollabField, che lo include SOLO se
// il form lo porta davvero (fallback offline, vedi collab-editor.tsx) —
// altrimenti sovrascriverebbe con un valore stantio la colonna Client.notes
// che il sidecar persiste in autonomia.
const UPDATE_CLIENT_FIELDS = CREATE_CLIENT_FIELDS.filter((f) => f !== "notes");

function buildData(
  formData: FormData,
  fields: readonly string[],
): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of fields) data[f] = String(formData.get(f) ?? "");
  return data;
}

export async function createClientAction(
  _prev: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  let newId: string;
  try {
    const actor = await requireUser();
    const created = await createClient(actor, buildData(formData, CREATE_CLIENT_FIELDS));
    newId = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/clienti/${newId}`);
}

export async function updateClientAction(
  _prev: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    await updateClient(actor, id, {
      ...buildData(formData, UPDATE_CLIENT_FIELDS),
      notes: readCollabField(formData, "notes"),
      expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    });
    return { success: "Cliente salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function changeClientStatusAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await changeClientStatus(actor, id, {
    status: String(formData.get("status") ?? ""),
  });
  // Nessuna revalidatePath: StatusAutoSelect fa già router.refresh() al successo.
}

export async function convertClientToLeadAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const lead = await convertClientToLead(actor, String(formData.get("id") ?? ""));
  revalidatePath("/dashboard/clienti");
  revalidatePath("/dashboard/lead");
  redirect(`/dashboard/lead/${lead.id}`);
}

export async function deleteClientAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const id = String(formData.get("id") ?? "");
  await deleteClient(actor, id);
  revalidatePath("/dashboard/clienti");
  revalidatePath(`/dashboard/clienti/${id}`);
}

/**
 * Carica un file e lo imposta come logo del cliente: due passaggi di
 * orchestrazione, nessuna regola qui dentro — l'upload passa dalla pipeline
 * allegati (whitelist MIME, magic bytes) e `setClientLogo` ricontrolla che sia
 * un raster di QUESTO cliente.
 *
 * Se il secondo passo rifiuta il file (es. un GIF: allegato valido, logo no)
 * l'allegato appena creato viene rimosso: altrimenti resterebbe un file
 * orfano fra gli allegati del cliente, caricato per un logo che non è mai
 * stato impostato.
 */
export async function uploadClientLogoAction(formData: FormData): Promise<ActionResult> {
  try {
    const actor = await requireUser();
    const clientId = String(formData.get("clientId") ?? "");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Nessun file selezionato");
    }

    const attachment = await uploadAttachment(actor, {
      entityType: "client",
      entityId: clientId,
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
      clientId,
    });

    try {
      await setClientLogo(actor, clientId, attachment.id);
    } catch (error) {
      await deleteAttachment(actor, attachment.id).catch(() => {});
      throw error;
    }
    revalidatePath(`/dashboard/clienti/${clientId}`);
    return { ok: true };
  } catch (error) {
    // Restituito, non lanciato: il messaggio deve arrivare al toast anche in
    // produzione (vedi ActionResult).
    return actionError(error);
  }
}

/** Stacca il logo dal cliente. Il file resta fra i suoi allegati. */
export async function removeClientLogoAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  await setClientLogo(actor, clientId, null);
  revalidatePath(`/dashboard/clienti/${clientId}`);
}

export async function addContactAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  await addContact(actor, {
    clientId,
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    role: String(formData.get("role") ?? ""),
    email: String(formData.get("email") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    isPrimary: formData.get("isPrimary") ? "true" : "false",
  });
  revalidatePath(`/dashboard/clienti/${clientId}`);
}

export async function removeContactAction(
  clientId: string,
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await removeContact(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}

export async function addTagToClientAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const name = String(formData.get("tagName") ?? "").trim();
  if (name) {
    const tag = await findOrCreateTag(actor, name);
    await assignTag(actor, tag.id, { entityType: "client", entityId: clientId });
  }
  revalidatePath(`/dashboard/clienti/${clientId}`);
}

export async function removeTagFromClientAction(
  clientId: string,
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await unassignTag(actor, String(formData.get("id") ?? ""), {
    entityType: "client",
    entityId: clientId,
  });
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
