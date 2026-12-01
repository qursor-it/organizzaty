import { publicAppUrlOk } from "@/lib/app-url";
import { isMailConfigured } from "@/modules/mailer/mailer.service";

/**
 * Gli avvisi della cancellazione possono partire? Servono la posta in uscita e un APP_URL pubblico
 * per i link: senza, nessun avviso arriverebbe e la richiesta di cancellazione si rifiuta (fallisce chiuso).
 */
export function deletionNoticesReady(): boolean {
  return isMailConfigured() && publicAppUrlOk();
}
