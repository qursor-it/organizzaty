import { z } from "zod";
import { emailField } from "@/lib/email";

/** Email della richiesta di cancellazione: si normalizza (spazi e maiuscole) prima di cercarla. */
export const erasureEmailSchema = emailField();

/** Il token del link: 43 caratteri base64url; il tetto evita di calcolare hash di input enormi. */
export const erasureTokenSchema = z.string().min(1).max(200);

/** La password della conferma: opzionale (chi non ha una password non la scrive), con un tetto di lunghezza. */
export const erasurePasswordSchema = z.string().min(1).max(1024);
