"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  createCommunication,
  deleteCommunication,
  updateCommunication,
} from "@/modules/communications/communication.service";

export interface CommunicationState {
  error?: string;
  success?: boolean;
}

function optional(formData: FormData, key: string): string | undefined {
  const v = String(formData.get(key) ?? "").trim();
  return v.length > 0 ? v : undefined;
}

export async function addCommunicationAction(
  _prev: CommunicationState,
  formData: FormData,
): Promise<CommunicationState> {
  try {
    const actor = await requireUser();
    await createCommunication(actor, {
      clientId: optional(formData, "clientId"),
      leadId: optional(formData, "leadId"),
      kind: String(formData.get("kind") ?? ""),
      direction: String(formData.get("direction") ?? "internal"),
      subject: optional(formData, "subject"),
      body: String(formData.get("body") ?? ""),
      occurredAt: optional(formData, "occurredAt"),
      fromAddress: optional(formData, "fromAddress"),
      toAddresses: optional(formData, "toAddresses"),
      durationMinutes: optional(formData, "durationMinutes"),
    });
    return { success: true };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateCommunicationAction(
  _prev: CommunicationState,
  formData: FormData,
): Promise<CommunicationState> {
  try {
    const actor = await requireUser();
    // Il corpo è di norma un documento collaborativo live (Yjs + Hocuspocus,
    // vedi CommunicationEditDialog in communications-section.tsx): in quel
    // caso il form non porta "body" e questa Server Action non deve
    // leggerlo/inviarlo, altrimenti sovrascriverebbe con un valore stantio la
    // colonna Communication.body che il sidecar persiste in autonomia. Se
    // invece il sidecar/WS non è raggiungibile, RichField degrada a un editor
    // classico form-submitted e "body" arriva davvero col form (vedi
    // readCollabField, stesso pattern di updateNoteAction).
    await updateCommunication(actor, String(formData.get("id") ?? ""), {
      kind: String(formData.get("kind") ?? ""),
      direction: String(formData.get("direction") ?? ""),
      subject: optional(formData, "subject"),
      body: readCollabField(formData, "body"),
      occurredAt: optional(formData, "occurredAt"),
      fromAddress: optional(formData, "fromAddress"),
      toAddresses: optional(formData, "toAddresses"),
      durationMinutes: optional(formData, "durationMinutes"),
    });
    return { success: true };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteCommunicationAction(
  formData: FormData,
): Promise<void> {
  const actor = await requireUser();
  await deleteCommunication(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
