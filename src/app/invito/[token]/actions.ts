"use server";

import { redirect } from "next/navigation";
import {
  acceptInvitationWithPassword,
  type AcceptFailure,
} from "@/modules/invitations/invitation.accept";

export interface AcceptInvitationState {
  /** Errore del modulo (password diversa o debole): il modulo resta e si corregge. */
  error?: string;
  /** L'invito non si puo' accettare: il modulo lascia il posto al messaggio. */
  failure?: Exclude<AcceptFailure, "weak_password" | "invalid_name"> | "error";
}

/**
 * Accetta l'invito con nome e password. A successo porta al login con un messaggio: l'accettazione
 * non apre nessuna sessione, il primo accesso passa dal login normale e dai suoi controlli.
 */
export async function acceptInvitationAction(
  _prev: AcceptInvitationState,
  formData: FormData,
): Promise<AcceptInvitationState> {
  const password = formData.get("password");
  const confirm = formData.get("confirm");
  if (typeof password !== "string" || password !== confirm) {
    return { error: "Le due password non coincidono." };
  }
  let result: Awaited<ReturnType<typeof acceptInvitationWithPassword>>;
  try {
    result = await acceptInvitationWithPassword({
      token: formData.get("token"),
      password,
      name: formData.get("name"),
    });
  } catch (error) {
    console.error("[invito] accettazione non completata:", error instanceof Error ? error.name : "errore");
    return { failure: "error" };
  }
  if (!result.ok) {
    if (result.state === "weak_password") return { error: "La password deve avere almeno 8 caratteri." };
    if (result.state === "invalid_name") {
      return { error: "Il nome non può contenere a capo, caratteri speciali o indirizzi web; al massimo 100 caratteri." };
    }
    return { failure: result.state };
  }
  redirect("/login?invitoAccettato=1");
}
