"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Option } from "@/app/dashboard/_components/breadcrumb-segment";
import type { NoteData } from "@/modules/notes/note.types";
import { assignNoteProjectAction, unlinkNoteProjectAction } from "../actions";
import type { NoteLinkView } from "./note-editor-types";

/**
 * Stato + handler del chip "Progetto" nella top bar dell'editor nota (TEXT e
 * CANVAS condividono lo stesso bisogno — v. note-editor-page.tsx e
 * note-canvas-page.tsx). Stessa mutation del combobox "Progetto" nel pannello
 * Dettagli (note-details-panel.tsx): riassegnazione aperta a chiunque possa
 * vedere la nota, non gated su `canEdit` (non è un'azione "sui contenuti").
 *
 * `displayProjectId` è uno stato ottimistico locale, non solo `note.projectId`
 * diretto: il chip è un controllo persistente (sempre visibile in top bar),
 * non una voce di menu che si richiude al click — senza rispecchiare subito
 * la scelta il click sembrerebbe non aver avuto effetto durante il
 * round-trip di `router.refresh()` (stesso principio di useNoteActions per
 * pin/colore).
 */
export function useNoteProjectBreadcrumb(
  note: NoteData,
  projects: (Option & { clientId: string })[],
  links: NoteLinkView[],
) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [displayProjectId, setDisplayProjectId] = useState(note.projectId);
  useEffect(() => setDisplayProjectId(note.projectId), [note.id, note.projectId]);

  const currentProject: Option | null = displayProjectId
    ? (projects.find((p) => p.id === displayProjectId) ?? {
        id: displayProjectId,
        name: links.find((l) => l.type === "project")?.label ?? "Progetto",
      })
    : null;

  // Solo i progetti del cliente della nota, più l'eventuale progetto già
  // assegnato (anche se di un altro cliente — v. note-details-panel.tsx per
  // lo stesso filtro sul combobox "Progetto" del pannello Dettagli).
  const projectOptions = projects.filter(
    (p) => p.clientId === (note.clientId ?? "") || p.id === displayProjectId,
  );

  function handleProjectChange(value: string) {
    const prev = displayProjectId;
    setDisplayProjectId(value || null);
    startTransition(async () => {
      const res = value
        ? await assignNoteProjectAction(note.id, value)
        : await unlinkNoteProjectAction(note.id);
      if (!res.ok) {
        setDisplayProjectId(prev);
        toast.error(res.error);
        return;
      }
      toast.success(value ? "Nota assegnata al progetto" : "Nota tolta dal progetto");
      router.refresh();
    });
  }

  return { currentProject, projectOptions, handleProjectChange, pending };
}
