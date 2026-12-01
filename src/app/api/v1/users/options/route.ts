import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listUserOptions } from "@/modules/users/user.service";

/**
 * Opzioni utente per la suggestion @mention (id + label): lista leggera,
 * niente paginazione (il numero di utenti interni è piccolo, vedi
 * mention-suggestion.tsx che la fetcha e filtra client-side). Gate identico a
 * `listUserOptions` (qualunque utente attivo): non è un dato sensibile, serve
 * solo a comporre la lista dei menzionabili.
 */
export async function GET() {
  try {
    const actor = await requireUser();
    const options = await listUserOptions(actor);
    return jsonData(options.map((o) => ({ id: o.id, label: o.name })));
  } catch (error) {
    return handleApiError(error);
  }
}
