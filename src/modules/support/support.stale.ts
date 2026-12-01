import { redirect } from "next/navigation";
import { hasSupportCookie } from "@/lib/auth/request-organization";
import { SUPPORT_EXIT_PATH } from "./support.constants";
import { resolveSupportSession } from "./support.session";

/**
 * Per le pagine fuori dalla dashboard (pannello, login, secondo passo, recupero password): se c'e'
 * un cookie di supporto che non regge piu' (consenso revocato o scaduto, flag perso) si passa dalla
 * rotta di uscita, che lo cancella e rimanda qui. Le pagine non possono toccare i cookie.
 */
export async function dropDeadSupportCookie(next: string): Promise<void> {
  if (!(await hasSupportCookie())) return;
  if (await resolveSupportSession()) return;
  redirect(`${SUPPORT_EXIT_PATH}?next=${encodeURIComponent(next)}`);
}
