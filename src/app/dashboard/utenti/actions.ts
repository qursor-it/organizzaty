"use server";

import { requireUser } from "@/lib/auth";
import { messageFromError } from "@/lib/errors";
import {
  createInvitation,
  resendInvitation,
  revokeInvitation,
} from "@/modules/invitations/invitation.service";
import {
  changeRole,
  createUserWithPassword,
  setActive,
  updateModuleAccess,
  updateProfile,
  updateUser,
} from "@/modules/users/user.service";

/** Stato condiviso delle azioni utenti (per toast lato client). */
export interface UserActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

export async function createUserWithPasswordAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  try {
    const actor = await requireUser();
    const user = await createUserWithPassword(actor, {
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      role: String(formData.get("role") ?? "member"),
    });
    return { ok: true, message: `Utente ${user.email} creato` };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function changeRoleAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  try {
    const actor = await requireUser();
    const user = await changeRole(actor, {
      userId: String(formData.get("userId") ?? ""),
      role: String(formData.get("role") ?? ""),
    });
    return { ok: true, message: `Ruolo di ${user.email} aggiornato` };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function updateUserAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  try {
    const actor = await requireUser();
    const userId = String(formData.get("userId") ?? "");
    const user = await updateUser(actor, {
      userId,
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      role: String(formData.get("role") ?? "member"),
      isActive: formData.get("isActive") === "true",
      newPassword: String(formData.get("newPassword") ?? ""),
    });
    // discordUserId/googleCalendarEmail vivono su UserProfile, non su User:
    // orchestra la seconda chiamata di servizio invece di infilarle in updateUser.
    await updateProfile(actor, userId, {
      discordUserId: String(formData.get("discordUserId") ?? ""),
      googleCalendarEmail: String(formData.get("googleCalendarEmail") ?? ""),
    });
    return { ok: true, message: `Utente ${user.name} aggiornato` };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function toggleActiveAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  try {
    const actor = await requireUser();
    const isActive = formData.get("isActive") === "true";
    const user = await setActive(actor, {
      userId: String(formData.get("userId") ?? ""),
      isActive,
    });
    return {
      ok: true,
      message: isActive
        ? `${user.email} riattivato`
        : `${user.email} disattivato`,
    };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function updateModuleAccessAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  try {
    const actor = await requireUser();
    let grants: unknown = [];
    try {
      grants = JSON.parse(String(formData.get("grants") ?? "[]"));
    } catch {
      grants = [];
    }
    await updateModuleAccess(actor, {
      userId: String(formData.get("userId") ?? ""),
      grants,
    });
    return { ok: true, message: "Permessi aggiornati" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/**
 * Stato delle azioni sugli inviti. `link` c'e' solo quando l'app non puo' mandare l'email
 * (SMTP non configurato) e solo nella risposta della creazione o del rinvio: chi lo riceve lo
 * mostra una volta e non lo conserva.
 */
export interface InvitationActionState extends UserActionState {
  link?: string | null;
  email?: string;
  /** Motivo breve per cui l'email non e' partita (l'invito esiste comunque). */
  emailError?: string | null;
}

/** Il pannello manda tutti i moduli: quelli a "nessuno" non sono permessi e non si salvano. */
function parseGrants(raw: FormDataEntryValue | null): unknown {
  try {
    const grants: unknown = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(grants)
      ? grants.filter((g) => !(g && typeof g === "object" && (g as { level?: unknown }).level === "none"))
      : [];
  } catch {
    return [];
  }
}

function invitationOutcome(
  result: Awaited<ReturnType<typeof createInvitation>>,
  verb: "creato" | "rinviato",
): InvitationActionState {
  const { invitation, link } = result;
  return {
    ok: true,
    message:
      link || invitation.emailError
        ? `Invito ${verb} per ${invitation.email}`
        : `Invito ${verb} a ${invitation.email}`,
    link,
    email: invitation.email,
    emailError: invitation.emailError,
  };
}

export async function createInvitationAction(
  _prev: InvitationActionState,
  formData: FormData,
): Promise<InvitationActionState> {
  try {
    const actor = await requireUser();
    const result = await createInvitation(actor, {
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      role: String(formData.get("role") ?? "member"),
      moduleAccess: parseGrants(formData.get("grants")),
    });
    return invitationOutcome(result, "creato");
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function resendInvitationAction(invitationId: string): Promise<InvitationActionState> {
  try {
    const actor = await requireUser();
    return invitationOutcome(await resendInvitation(actor, String(invitationId)), "rinviato");
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

export async function revokeInvitationAction(invitationId: string): Promise<InvitationActionState> {
  try {
    const actor = await requireUser();
    await revokeInvitation(actor, String(invitationId));
    return { ok: true, message: "Invito revocato" };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
