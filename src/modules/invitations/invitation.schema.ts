import { z } from "zod";
import { ModuleAccessLevel, Role } from "@/generated/prisma/client";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { emailField } from "@/lib/email";
import { NAME_MAX, plainName } from "@/lib/plain-name";

/** Un permesso per modulo, come in `UserModuleAccess`. */
export const moduleAccessGrantSchema = z.object({
  module: z.enum(MODULE_KEYS),
  level: z.nativeEnum(ModuleAccessLevel),
});

/**
 * Input di un invito. L'email si normalizza qui (spazi e maiuscole): `Mario@Rossi.it` e
 * `mario@rossi.it` sono la stessa persona. Che l'owner sia ammesso solo con il permesso lo
 * decide il service, che conosce chi invita.
 */
export const createInvitationSchema = z.object({
  // Il nome finisce nell'email a chi riceve l'invito: stesse regole della registrazione.
  name: plainName("Nome", NAME_MAX),
  email: emailField(),
  role: z.nativeEnum(Role).default(Role.member),
  moduleAccess: z
    .array(moduleAccessGrantSchema)
    .max(MODULE_KEYS.length)
    .default([])
    .refine((grants) => new Set(grants.map((g) => g.module)).size === grants.length, {
      message: "Un solo livello per modulo",
    }),
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

/** Id di un invito (cuid): il tetto evita di cercare con input enormi. */
export const invitationIdSchema = z.string().min(1).max(100);
