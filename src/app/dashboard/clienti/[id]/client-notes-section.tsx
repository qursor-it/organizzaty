"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Plus } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { NoteFolderData } from "@/modules/note-folders/note-folder.types";
import type { NoteData, NoteKind } from "@/modules/notes/note.types";
import { ClientNotesGrid } from "./client-notes-grid";

/** Il dialog (con dentro l'editor note) arriva in un chunk a parte, al primo
 * click sulla tile: importato staticamente pesava sul caricamento della scheda
 * anche per chi una nota non la crea. Stesso trattamento dell'azione rapida
 * omonima, v. client-quick-actions.tsx. */
const NoteCreateDialog = dynamic(
  () => import("@/app/dashboard/note/note-create-dialog").then((m) => m.NoteCreateDialog),
  { ssr: false },
);

/**
 * Sezione "Note" della scheda cliente: la griglia con la card unificata del
 * modulo Note (v. note-card.tsx) più la tile tratteggiata «Nuova nota» come
 * ultima cella — stesso pattern della board note, dove la creazione sta nella
 * griglia e non in un bottone staccato sopra di essa.
 */
export function ClientNotesSection({
  clientId,
  projectId,
  kind = "NOTE",
  notes,
  actorId,
  isPrivileged,
  userNames,
  users = [],
  folders = [],
}: {
  clientId: string;
  /** Pagina progetto: la nota nuova nasce collegata anche al progetto. */
  projectId?: string;
  /**
   * Sezione di appartenenza delle voci mostrate: la stessa sezione serve la
   * card «Note» e la card «Knowledge base» della scheda cliente. Cambia la
   * tile di creazione (etichetta + kind fissato nel dialog). Default "NOTE".
   */
  kind?: NoteKind;
  notes: NoteData[];
  actorId: string;
  isPrivileged: boolean;
  userNames: Record<string, string>;
  users?: { id: string; name: string }[];
  folders?: NoteFolderData[];
}) {
  // Come nelle azioni rapide: il dialog nasce al primo click e da lì resta
  // montato (è il montaggio a scaricarne il chunk).
  const [createMounted, setCreateMounted] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // Su telefono la lista al posto delle tile, come fa la board note: le tile
  // sono alte e in colonna singola riempirebbero mezzo schermo per cinque note.
  const isMobile = useIsMobile();
  const view = isMobile ? "list" : "grid";
  const createLabel = kind === "KNOWLEDGE" ? "Nuova voce" : "Nuova nota";

  function openCreate() {
    setCreateMounted(true);
    setCreateOpen(true);
  }

  return (
    <>
      <ClientNotesGrid
        notes={notes}
        actorId={actorId}
        isPrivileged={isPrivileged}
        userNames={userNames}
        users={users}
        folders={folders}
        view={view}
        trailing={
          <button
            type="button"
            onClick={openCreate}
            className={cn(
              "flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground",
              // In lista la tile è una riga come le altre; in griglia deve
              // reggere l'altezza delle card accanto.
              view === "grid" && "min-h-[104px]",
            )}
          >
            <Plus className="size-4 shrink-0" aria-hidden />
            {createLabel}
          </button>
        }
      />

      {/* Dialog controllato: il trigger è la tile qui sopra. Il cliente è
          fissato, quindi le righe Cartella e Cliente spariscono dal form. */}
      {createMounted ? (
        <NoteCreateDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          kind={kind}
          clients={[]}
          fixedClientId={clientId}
          fixedProjectId={projectId}
          users={users}
        />
      ) : null}
    </>
  );
}
