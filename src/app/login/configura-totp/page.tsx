import { redirect } from "next/navigation";
import { PublicAuthCard } from "@/components/public-auth-card";
import { peekTicketValue, readTicket } from "@/lib/auth/mfa-ticket";
import { SECOND_STEP_ERROR_URL } from "../login-errors";
import { beginEnrollment } from "@/modules/totp/totp.service";
import { loadLoginUser } from "@/modules/users/user.service";
import { EnrollForm } from "./enroll-form";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";

export const metadata = { title: "Attiva il secondo fattore", robots: { index: false } };

export default async function EnrollPage() {
  await dropDeadSupportCookie("/login/configura-totp");
  const value = await peekTicketValue();
  const ticket = value ? readTicket(value) : null;
  if (!ticket || (ticket.mode !== "enroll" && ticket.mode !== "enrolled")) redirect(SECOND_STEP_ERROR_URL);
  // Dopo la conferma l'azione cambia il cookie in `enrolled` e Next ridisegna la pagina: qui non si
  // rigenera il segreto, i codici di recupero li ha gia' in mano il modulo.
  if (ticket.mode === "enrolled") {
    return (
      <PublicAuthCard
        title="Attiva il secondo fattore"
        description="Gli amministratori della piattaforma entrano con un codice in più"
      >
        <EnrollForm secret="" qrSvg="" enrolled />
      </PublicAuthCard>
    );
  }
  const user = await loadLoginUser(ticket.userId);
  if (!user) redirect(SECOND_STEP_ERROR_URL);
  // Un segreto nuovo a ogni apertura: chi abbandona l'attivazione non resta con uno vecchio. Esce
  // verso il browser una volta, qui, e non si rilegge.
  const { secret, qrSvg } = await beginEnrollment(user.id, user.email);
  return (
    <PublicAuthCard
      title="Attiva il secondo fattore"
      description="Gli amministratori della piattaforma entrano con un codice in più"
    >
      <EnrollForm secret={secret} qrSvg={qrSvg} />
    </PublicAuthCard>
  );
}
