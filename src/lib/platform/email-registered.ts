import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";

/**
 * Esiste gia' un account con questa email (cercata nella forma canonica, `normalizeEmail`) e qualunque sia il suo
 * stato (disattivato o eliminato compresi): l'email e' unica in tutta la piattaforma, e una
 * persona che ha un account non si invita in un'altra azienda. Gira su `platformDb` perche' `User`
 * e' globale e questo controllo non deve dipendere dall'azienda in contesto ne' da una futura
 * policy di sola lettura sulla tabella.
 */
export async function isEmailRegistered(email: string): Promise<boolean> {
  const row = await platformDb.user.findFirst({
    where: { email: normalizeEmail(email) },
    select: { id: true },
  });
  return row !== null;
}
