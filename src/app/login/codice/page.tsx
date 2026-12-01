import { redirect } from "next/navigation";
import { PublicAuthCard } from "@/components/public-auth-card";
import { peekTicketValue, readTicket } from "@/lib/auth/mfa-ticket";
import { SECOND_STEP_ERROR_URL } from "../login-errors";
import { CodeForm } from "./code-form";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";

export const metadata = { title: "Codice di accesso", robots: { index: false } };

export default async function CodePage({ searchParams }: { searchParams: Promise<{ recupero?: string }> }) {
  await dropDeadSupportCookie("/login/codice");
  const value = await peekTicketValue();
  const ticket = value ? readTicket(value) : null;
  // Senza un biglietto valido per il codice non c'e' niente da fare qui: si riparte dalla password.
  if (!ticket || ticket.mode !== "verify") redirect(SECOND_STEP_ERROR_URL);
  const { recupero } = await searchParams;
  return (
    <PublicAuthCard
      title="Codice di accesso"
      description={recupero === "1" ? "Scrivi uno dei tuoi codici di recupero" : "Scrivi il codice a 6 cifre della tua app"}
    >
      <CodeForm recovery={recupero === "1"} />
    </PublicAuthCard>
  );
}
