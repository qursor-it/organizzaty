import { canReadNotes } from "@/modules/notes/note.permissions";
import { Library } from "lucide-react";
import type { CurrentUser } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/permissions";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { listNotes } from "@/modules/notes/note.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { ClientNotesSection } from "./client-notes-section";
import { SectionCard, SectionLink } from "../../_components/section-card";

/** Voci mostrate in card: l'archivio completo del cliente è nella board KB. */
const MAX_ENTRIES = 5;

/**
 * Card «Knowledge base» della scheda cliente: gemella della card Note, stessa
 * griglia e stessa tile di creazione (`ClientNotesSection`), ma sulle voci
 * `kind="KNOWLEDGE"`. Le cartelle passate sono quelle dell'albero KB (per
 * "Sposta in cartella…" dal kebab della card).
 */
export async function ClientKnowledgeCard({
  actor,
  clientId,
}: {
  actor: CurrentUser;
  clientId: string;
}) {
  // Modulo spento o senza lettura: niente card (il service negherebbe e romperebbe la pagina).
  if (!canReadNotes(actor)) return null;
  const [entries, users, folders] = await Promise.all([
    // Come per le note, la visibilità è già applicata dalla query: `total` è il
    // conteggio di quelle che l'attore può vedere.
    listNotes(actor, { kind: "KNOWLEDGE", clientId, pageSize: MAX_ENTRIES }),
    listUserOptions(actor),
    listNoteFolders(actor, "KNOWLEDGE"),
  ]);
  const userNames = Object.fromEntries(
    await resolveUserNames(entries.items.map((n) => n.authorId)),
  );

  return (
    <SectionCard
      id="knowledge"
      title="Knowledge base"
      icon={Library}
      count={entries.total}
      action={
        <SectionLink
          href={`/dashboard/knowledge?client=${clientId}`}
          label="Tutta la knowledge base"
        />
      }
    >
      <ClientNotesSection
        clientId={clientId}
        kind="KNOWLEDGE"
        notes={entries.items}
        actorId={actor.id}
        isPrivileged={hasModuleAccess(actor, "notes", "manage")}
        userNames={userNames}
        users={users}
        folders={folders}
      />
    </SectionCard>
  );
}
