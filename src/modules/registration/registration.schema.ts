import { z } from "zod";
import { emailField } from "@/lib/email";
import { NAME_MAX, ORGANIZATION_NAME_MAX, plainName } from "@/lib/plain-name";

/** Richiesta di registrazione (C1). Le regole sui nomi stanno in `@/lib/plain-name`. */

/** La casella dei termini: "on" dal form, `true` da una chiamata diretta; il resto non vale. */
const acceptTerms = z
  .unknown()
  .refine((v) => v === true || v === "on" || v === "true", "Per registrarti devi accettare i termini e la privacy");

export const registrationRequestSchema = z.object({
  name: plainName("Nome", NAME_MAX),
  email: emailField(),
  organizationName: plainName("Nome dell'azienda", ORGANIZATION_NAME_MAX),
  invoicingMode: z.enum(["professionista", "azienda"]),
  acceptTerms,
});

export type RegistrationRequest = z.infer<typeof registrationRequestSchema>;
