import { findMailRecipients } from "./mail-recipients";
import { sendMail } from "./mailer.service";
import { renderSecurityNotice, type SecurityNoticeKind } from "./templates/security-notice";

/**
 * Avviso di sicurezza all'interessato (TOTP attivato, codici rigenerati, password cambiata).
 * Non lancia mai e non cambia l'esito dell'operazione che lo ha causato: se l'utente non e'
 * piu' attivo, o l'invio fallisce, l'avviso semplicemente non parte.
 */
export async function sendSecurityNotice(userId: string, kind: SecurityNoticeKind): Promise<void> {
  try {
    const [user] = await findMailRecipients([userId]);
    if (!user) return;
    const mail = renderSecurityNotice({ name: user.name, kind, when: new Date() });
    await sendMail({ kind: "security_notice", to: user.email, ...mail });
  } catch (error) {
    console.error("[security-notice] avviso non inviato:", error instanceof Error ? error.name : "errore");
  }
}
