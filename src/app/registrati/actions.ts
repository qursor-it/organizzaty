"use server";

import { clientIpFromHeaders } from "@/lib/client-ip";
import { after } from "next/server";
import { requestRegistration } from "@/modules/registration/registration.service";

export interface RegistrationFormState {
  sent?: boolean;
  closed?: boolean;
  captchaFailed?: boolean;
  error?: string;
  /** I campi gia' scritti (mai la casella dei termini), rimessi nel modulo dopo un errore. */
  values?: { name: string; email: string; organizationName: string; invoicingMode: string };
}

/**
 * Chiede la registrazione. La risposta e' identica per qualunque indirizzo (nuovo, con un account, con un
 * invito pendente, oltre i limiti); riga ed email partono dopo la risposta, legate ad `after()` di Next.
 */
export async function requestRegistrationAction(
  _prev: RegistrationFormState,
  formData: FormData,
): Promise<RegistrationFormState> {
  const result = await requestRegistration(
    {
      name: formData.get("name"),
      email: formData.get("email"),
      organizationName: formData.get("organizationName"),
      invoicingMode: formData.get("invoicingMode"),
      acceptTerms: formData.get("acceptTerms"),
      captchaToken: formData.get("cf-turnstile-response"),
      ip: await clientIpFromHeaders(),
    },
    (work) => after(work),
  );
  if (result.ok) return { sent: true };
  if (result.reason === "closed") return { closed: true };
  const text = (key: string) => {
    const v = formData.get(key);
    return typeof v === "string" ? v.slice(0, 254) : "";
  };
  const values = { name: text("name"), email: text("email"), organizationName: text("organizationName"), invoicingMode: text("invoicingMode") };
  if (result.reason === "captcha") return { values, captchaFailed: true, error: "Verifica non riuscita, riprova" };
  return {
    values,
    error: "Controlla i campi: nome e azienda senza indirizzi web, un'email valida e la casella dei termini spuntata.",
  };
}
