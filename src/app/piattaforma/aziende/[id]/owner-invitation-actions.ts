"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { inviteAnotherOwner, resendOwnerInvitation, revokeOwnerInvitation } from "@/modules/platform/owner-invitation.service";

/** Azioni server del riquadro "Invito dell'owner": l'amministratore viene sempre da `requirePlatformAdmin()`. */

export interface OwnerInvitationState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** Presente solo senza SMTP: il link, mostrato questa volta e mai piu'. */
  link?: string | null;
}

const idSchema = z.string().min(1).max(100);

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function messageOf(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Valori non validi";
  return error instanceof Error ? error.message : "Operazione non riuscita";
}

async function run(
  formData: FormData,
  body: (admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, organizationId: string) => Promise<OwnerInvitationState>,
): Promise<OwnerInvitationState> {
  const admin = await requirePlatformAdmin();
  try {
    const organizationId = idSchema.parse(text(formData, "organizationId"));
    const result = await body(admin, organizationId);
    revalidatePath(`/piattaforma/aziende/${organizationId}`);
    return { ok: true, ...result };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

function deliveryMessage(d: { link: string | null; emailSent: boolean }): OwnerInvitationState {
  if (d.link) return { message: "Email non configurata: manda tu questo link. Non verra' mostrato di nuovo.", link: d.link };
  return { message: d.emailSent ? "Email partita" : "L'email non e' partita: riprova a rinviare" };
}

export async function resendOwnerInvitationAction(_prev: OwnerInvitationState, formData: FormData): Promise<OwnerInvitationState> {
  return run(formData, async (admin, id) => deliveryMessage(await resendOwnerInvitation(admin, id, idSchema.parse(text(formData, "invitationId")))));
}

export async function revokeOwnerInvitationAction(_prev: OwnerInvitationState, formData: FormData): Promise<OwnerInvitationState> {
  return run(formData, async (admin, id) => {
    await revokeOwnerInvitation(admin, id, idSchema.parse(text(formData, "invitationId")), text(formData, "reason"));
    return { message: "Invito revocato" };
  });
}

export async function inviteAnotherOwnerAction(_prev: OwnerInvitationState, formData: FormData): Promise<OwnerInvitationState> {
  return run(formData, async (admin, id) =>
    deliveryMessage(await inviteAnotherOwner(admin, id, { ownerName: text(formData, "ownerName"), ownerEmail: text(formData, "ownerEmail") })),
  );
}
