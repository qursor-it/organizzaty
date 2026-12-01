"use client";

import {
  CanvasExcalidraw,
  CanvasExcalidrawStatic,
  useCanvasCollabSession,
} from "@/components/editor/canvas-collab-editor";
import { buildDocName } from "@/lib/collab/registry";
import { NoteFullscreenShell } from "./note-fullscreen-shell";
import type { NoteEditorSharedProps } from "./note-editor-types";

/**
 * Editor a tutto schermo per le note CANVAS (Fase 3): Excalidraw + Yjs/
 * Hocuspocus dentro il guscio comune delle note a tutto schermo (titolo,
 * presenza/sync, pannello Dettagli, kebab).
 */
export function NoteCanvasPage(props: NoteEditorSharedProps) {
  const { note, canEdit } = props;
  const docName = buildDocName("canvas", note.id);
  const session = useCanvasCollabSession({ docName, fallbackValue: note.content });
  const isCollab = session.mode === "collab" && session.provider && session.user;
  // A sidecar giù il canvas resta in sola lettura: al ritorno del sidecar
  // vincerebbe la scena del suo doc Yjs e le modifiche fatte intanto andrebbero perse.

  return (
    <NoteFullscreenShell
      {...props}
      session={session}
      untitledLabel="Canvas senza titolo"
      bodyClassName="excalidraw-wrapper"
    >
      {() =>
        isCollab ? (
          <CanvasExcalidraw session={session} editable={canEdit} />
        ) : (
          <CanvasExcalidrawStatic fallbackValue={note.content} />
        )
      }
    </NoteFullscreenShell>
  );
}
