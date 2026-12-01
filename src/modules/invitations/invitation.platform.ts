import { INVITATION_TTL_MS } from "./invitation.service";
import { isMailConfigured, sendMail } from "@/modules/mailer/mailer.service";
import { appUrl, renderInvitation } from "@/modules/mailer/templates";
import { PLATFORM_INVITER_NAME } from "./invitation.accept.repository";
import { recordEmailOutcome } from "@/modules/platform/organization-create.repository";

/**
 * Inviti emessi dalla piattaforma (B5): il primo owner di un'azienda creata dal pannello. L'invito
 * non ha un membro che lo ha scritto, quindi la regola di B4 ("chi ha invitato puo' ancora farlo")
 * diventa, in `inviterStillAllowed`, "chi l'ha emesso e' ancora un amministratore attivo". Qui l'emissione.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NO_MAIL_CONFIG = "Invio email non configurato";

export function platformInviteUrl(token: string): string | null {
  return appUrl(`/invito/${token}`);
}

/**
 * Spedisce l'email d'invito con il mittente "Il team di Organizzaty". Come in B4 l'esito si annota
 * sull'invito e non cambia mai l'esito di chi chiama; senza SMTP il link torna a chi chiama, una volta.
 */
export async function deliverPlatformInvitation(input: {
  invitationId: string;
  token: string;
  organizationName: string;
  ownerName: string;
  ownerEmail: string;
}): Promise<{ link: string | null; emailSent: boolean }> {
  const url = platformInviteUrl(input.token);
  let outcome: { emailSentAt: Date | null; emailError: string | null };
  try {
    if (!url) {
      outcome = { emailSentAt: null, emailError: "APP_URL non impostata" };
    } else {
      const mail = renderInvitation({
        inviterName: PLATFORM_INVITER_NAME,
        organizationName: input.organizationName,
        inviteeName: input.ownerName,
        url,
        expiresInDays: INVITATION_TTL_MS / DAY_MS,
      });
      const result = await sendMail({ kind: "invitation", to: input.ownerEmail, ...mail });
      if (result.status === "sent") outcome = { emailSentAt: new Date(), emailError: null };
      else if (result.status === "failed") outcome = { emailSentAt: null, emailError: result.reason };
      else outcome = { emailSentAt: null, emailError: NO_MAIL_CONFIG };
    }
  } catch (error) {
    console.error("[invitation] invio non completato:", error instanceof Error ? error.name : "errore");
    outcome = { emailSentAt: null, emailError: "errore sconosciuto" };
  }
  try {
    await recordEmailOutcome(input.invitationId, outcome);
  } catch (error) {
    console.error("[invitation] esito dell'invio non annotato:", error instanceof Error ? error.name : "errore");
  }
  return { link: isMailConfigured() ? null : url, emailSent: outcome.emailSentAt !== null };
}
