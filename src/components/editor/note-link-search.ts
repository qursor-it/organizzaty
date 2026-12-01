import type { NoteLinkSearch } from "./note-link-suggestion";

/**
 * Ricerca del picker `[[` per gli editor dell'app. La server action si carica
 * alla prima ricerca e non all'import: l'editor è montato ovunque (task,
 * clienti, dialog) e non deve portarsi dietro la catena auth della action solo
 * per esistere — nei test dei componenti trascinerebbe next-auth.
 */
export const searchNoteLinks: NoteLinkSearch = async (query) => {
  const { searchNoteLinksAction } = await import("@/app/dashboard/_components/note-link-actions");
  return searchNoteLinksAction(query);
};
