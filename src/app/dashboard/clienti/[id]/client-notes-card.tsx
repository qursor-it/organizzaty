import { canReadNotes } from "@/modules/notes/note.permissions";
import { StickyNote } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { listNotes } from "@/modules/notes/note.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { ClientNotesSection } from "./client-notes-section";
import { SectionCard, SectionLink } from "../../_components/section-card";

/** Note mostrate in card: l'archivio completo del cliente è nel modulo Note. */
const MAX_NOTES = 5;

/** Card «Note»: note del cliente + nomi utente per gli autori. */
export async function ClientNotesCard({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  // Modulo spento o senza lettura: niente card (il service negherebbe e romperebbe la pagina).
  if (!canReadNotes(actor)) return null;
  const [notes, users, folders] = await Promise.all([
    // La visibilità delle note è già applicata dalla query: `total` è il
    // conteggio di quelle che l'attore può vedere, non di tutte.
    listNotes(actor, { clientId, pageSize: MAX_NOTES }),
    listUserOptions(actor),
    listNoteFolders(actor),
  ]);
  const userNames = Object.fromEntries(
    await resolveUserNames(notes.items.map((n) => n.authorId)),
  );

  return (
    <SectionCard
      id="note"
      title="Note"
      icon={StickyNote}
      count={notes.total}
      action={
        <SectionLink href={`/dashboard/note?client=${clientId}`} label="Tutte le note" />
      }
    >
      <ClientNotesSection
        clientId={clientId}
        notes={notes.items}
        actorId={actor.id}
        isPrivileged={hasModuleAccess(actor, "notes", "manage")}
        userNames={userNames}
        users={users}
        folders={folders}
      />
    </SectionCard>
  );
}
