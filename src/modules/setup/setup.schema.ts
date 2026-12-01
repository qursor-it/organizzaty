import { z } from "zod";
import { emailField } from "@/lib/email";
import { NAME_MAX, ORGANIZATION_NAME_MAX, plainName } from "@/lib/plain-name";
import { newPasswordSchema } from "@/modules/users/user.schema";

/** Primo avvio di un'installazione self-hosted: azienda e primo amministratore. */
export const setupSchema = z.object({
  organizationName: plainName("Nome dell'azienda", ORGANIZATION_NAME_MAX),
  name: plainName("Nome", NAME_MAX),
  email: emailField(),
  password: newPasswordSchema,
});

export type SetupInput = z.infer<typeof setupSchema>;
