import { cookies } from "next/headers";
import { supportCookieDeletion } from "./support.constants";

/**
 * Cancella il cookie di supporto con gli stessi attributi dell'ingresso (vedi supportCookieDeletion):
 * un cookie `__Host-` senza `Secure` il browser lo ignora. Nei componenti server i cookie sono
 * di sola lettura: e' un best effort, la prima rotta o azione che passa lo cancella.
 */
export async function clearSupportCookie(): Promise<void> {
  try {
    (await cookies()).set(supportCookieDeletion());
  } catch {
    /* render di un componente */
  }
}
