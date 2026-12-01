import { z } from "zod";
import { emailField } from "@/lib/email";
import { newPasswordSchema } from "@/modules/users/user.schema";

/** Email della richiesta di recupero: si normalizza (spazi e maiuscole) prima di cercarla. */
export const resetEmailSchema = emailField();

/** Il token del link: 43 caratteri base64url; il tetto evita di calcolare hash di input enormi. */
export const resetTokenSchema = z.string().min(1).max(200);

export { newPasswordSchema };
