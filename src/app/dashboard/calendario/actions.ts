"use server";

import { requireUser } from "@/lib/auth";
import { wallTimeToUtc } from "@/lib/datetime";
import { messageFromError } from "@/lib/errors";
import {
  createEvent,
  deleteEvent,
  updateEvent,
} from "@/modules/calendar/calendar.service";

export interface EventState {
  error?: string;
  success?: string;
}

/** datetime-local (ora di parete Europe/Rome) → ISO UTC; "" se vuoto. */
function toUtcIso(raw: string): string {
  return raw ? wallTimeToUtc(raw).toISOString() : "";
}

/** Estrae start/end/allDay dal form. Per gli eventi all-day usa 00:00 → 23:59. */
function eventTimes(formData: FormData): {
  startAt: string;
  endAt: string;
  allDay: boolean;
} {
  // Checkbox: presente ("on") se spuntato, assente (null) se non spuntato.
  const allDay = formData.get("allDay") !== null;
  const s = String(formData.get("startAt") ?? "");
  const e = String(formData.get("endAt") ?? "");
  if (allDay) {
    return {
      startAt: s ? toUtcIso(`${s.slice(0, 10)}T00:00`) : "",
      endAt: e ? toUtcIso(`${e.slice(0, 10)}T23:59`) : "",
      allDay: true,
    };
  }
  return { startAt: toUtcIso(s), endAt: toUtcIso(e), allDay: false };
}

export async function createEventAction(
  _prev: EventState,
  formData: FormData,
): Promise<EventState> {
  try {
    const actor = await requireUser();
    const { startAt, endAt, allDay } = eventTimes(formData);
    await createEvent(actor, {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      startAt,
      endAt,
      allDay,
      clientId: String(formData.get("clientId") ?? ""),
      projectId: String(formData.get("projectId") ?? ""),
      participantIds: formData.getAll("participantIds").map(String),
      externalGuestEmails: formData.getAll("externalGuestEmails").map(String),
    });
    return { success: "Evento creato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function updateEventAction(
  _prev: EventState,
  formData: FormData,
): Promise<EventState> {
  try {
    const actor = await requireUser();
    const { startAt, endAt, allDay } = eventTimes(formData);
    await updateEvent(actor, String(formData.get("id") ?? ""), {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      startAt,
      endAt,
      allDay,
      clientId: String(formData.get("clientId") ?? ""),
      participantIds: formData.getAll("participantIds").map(String),
      externalGuestEmails: formData.getAll("externalGuestEmails").map(String),
    });
    return { success: "Evento aggiornato" };
  } catch (error) {
    return { error: messageFromError(error) };
  }
}

export async function deleteEventAction(formData: FormData): Promise<void> {
  const actor = await requireUser();
  await deleteEvent(actor, String(formData.get("id") ?? ""));
  // Nessuna revalidatePath: ConfirmDeleteButton fa già router.refresh() al successo.
}
