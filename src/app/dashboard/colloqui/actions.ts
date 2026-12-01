"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { wallTimeToUtc } from "@/lib/datetime";
import { messageFromError } from "@/lib/errors";
import {
  changeCandidateStatus,
  createCandidate,
  createInterview,
  deleteCandidate,
  deleteInterview,
  rateInterview,
  updateCandidate,
  updateInterview,
} from "@/modules/candidates/candidate.service";

export interface CandidateFormState {
  error?: string;
  success?: string;
}

const CANDIDATE_FIELDS = [
  "firstName",
  "lastName",
  "email",
  "phone",
  "position",
  "source",
  "profileUrl",
  "notes",
] as const;

function readFields(formData: FormData, fields: readonly string[]): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of fields) data[f] = String(formData.get(f) ?? "");
  return data;
}

/** "YYYY-MM-DDTHH:mm" in ora di Roma → ISO UTC; vuoto resta vuoto ("nessuna data"). */
function wallToIso(raw: FormDataEntryValue | null): string {
  const value = String(raw ?? "");
  return value ? wallTimeToUtc(value).toISOString() : "";
}

function readInterview(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    scheduledAt: wallToIso(formData.get("scheduledAt")),
    durationMinutes: String(formData.get("durationMinutes") ?? ""),
    location: String(formData.get("location") ?? ""),
    notes: String(formData.get("notes") ?? ""),
    interviewerIds: formData.getAll("interviewerIds").map(String),
  };
}

export async function createCandidateAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  let id: string;
  try {
    const actor = await requireUser();
    const created = await createCandidate(actor, readFields(formData, CANDIDATE_FIELDS));
    id = created.id;
  } catch (error) {
    return { error: messageFromError(error) };
  }
  redirect(`/dashboard/colloqui/${id}`);
}

export async function updateCandidateAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  try {
    const actor = await requireUser();
    await updateCandidate(actor, String(formData.get("id") ?? ""), readFields(formData, CANDIDATE_FIELDS));
    return { success: "Candidato salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function changeCandidateStatusAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await changeCandidateStatus(actor, String(formData.get("id") ?? ""), {
    status: String(formData.get("status") ?? ""),
  });
  // Nessuna revalidatePath: StatusAutoSelect fa già router.refresh() al successo.
}

export async function deleteCandidateAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteCandidate(actor, String(formData.get("id") ?? ""));
  // ConfirmDeleteButton porta all'elenco (redirectTo).
}

export async function createInterviewAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  try {
    const actor = await requireUser();
    await createInterview(actor, String(formData.get("candidateId") ?? ""), {
      ...readInterview(formData),
      addToCalendar: formData.get("addToCalendar") === "on",
    });
    return { success: "Colloquio aggiunto" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateInterviewAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  try {
    const actor = await requireUser();
    await updateInterview(actor, String(formData.get("id") ?? ""), {
      ...readInterview(formData),
      status: String(formData.get("status") ?? "") || undefined,
    });
    return { success: "Colloquio salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteInterviewAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteInterview(actor, String(formData.get("id") ?? ""));
}

export async function rateInterviewAction(
  _prev: CandidateFormState,
  formData: FormData,
): Promise<CandidateFormState> {
  try {
    const actor = await requireUser();
    await rateInterview(actor, String(formData.get("interviewId") ?? ""), {
      score: String(formData.get("score") ?? ""),
      comment: String(formData.get("comment") ?? ""),
    });
    return { success: "Voto salvato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}
