"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import { readCollabField } from "@/lib/collab/form-field";
import {
  archiveProject,
  createProject,
  updateProject,
} from "@/modules/projects/project.service";

export interface ProjectFormState {
  error?: string;
  success?: string;
}

const CREATE_FIELDS = [
  "clientId",
  "name",
  "description",
  "status",
  "startDate",
  "endDate",
  "estimatedHours",
  "billedHours",
  "budgetAmount",
] as const;

// In modifica la descrizione è di norma un documento collaborativo live (Yjs
// + Hocuspocus, vedi RichField in project-form.tsx): in quel caso il form non
// porta alcun campo "description". Escluso qui dai campi "sempre presenti"
// (buildData) e gestito a parte con readCollabField, che lo include SOLO se
// il form lo porta davvero (fallback offline, vedi collab-editor.tsx) —
// altrimenti sovrascriverebbe con un valore stantio la colonna
// Project.description che il sidecar persiste in autonomia.
const UPDATE_FIELDS = CREATE_FIELDS.filter((f) => f !== "description");

function buildData(
  formData: FormData,
  fields: readonly string[],
): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of fields) data[f] = String(formData.get(f) ?? "");
  return data;
}

export async function createProjectAction(
  _prev: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  let newId: string;
  try {
    const actor = await requireUser();
    const created = await createProject(actor, buildData(formData, CREATE_FIELDS));
    newId = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/progetti/${newId}`);
}

/**
 * Crea un progetto "al volo" da un altro contesto (es. il modale del task):
 * niente redirect, ritorna id e nome così il chiamante può selezionarlo subito
 * senza passare dalla pagina Progetti. Nome e cliente sono gli unici campi:
 * il resto resta ai default dello schema (stato "draft").
 */
export async function createProjectInlineAction(input: {
  name: string;
  clientId: string;
}): Promise<{ id: string; name: string; clientId: string } | { error: string }> {
  try {
    const actor = await requireUser();
    const created = await createProject(actor, {
      name: input.name,
      clientId: input.clientId,
    });
    return { id: created.id, name: created.name, clientId: created.clientId };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateProjectAction(
  _prev: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  try {
    const actor = await requireUser();
    const id = String(formData.get("id") ?? "");
    // Solo i campi che il form porta: il dialog «Modifica dati» della pagina
    // progetto non ha nome e stato (stanno nell'header, salvati a parte) e
    // un campo assente non va svuotato. Un campo presente ma vuoto resta
    // un azzeramento (es. data di fine tolta).
    const fields = UPDATE_FIELDS.filter((f) => formData.has(f));
    await updateProject(actor, id, {
      ...buildData(formData, fields),
      description: readCollabField(formData, "description"),
    });
    return { success: "Progetto salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function archiveProjectAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await archiveProject(actor, String(formData.get("id") ?? ""));
  revalidatePath("/dashboard/progetti");
}
