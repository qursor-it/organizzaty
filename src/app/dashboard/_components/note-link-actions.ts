"use server";

import { requireUser } from "@/lib/auth";
import { searchNotesForLink } from "@/modules/notes/note.service";
import type { NoteLinkOption } from "@/modules/notes/note.types";

/**
 * Picker `[[` dell'editor: note da collegare, cercate per titolo tra quelle
 * visibili all'utente. Best-effort come la ricerca utenti delle @mention: un
 * errore (permesso mancante, DB) dà una lista vuota, non un crash dell'editor.
 */
export async function searchNoteLinksAction(query: string): Promise<NoteLinkOption[]> {
  try {
    const actor = await requireUser();
    return await searchNotesForLink(actor, { q: query });
  } catch {
    return [];
  }
}
