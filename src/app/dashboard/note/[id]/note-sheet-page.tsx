"use client";

import { useCallback, useRef, useState } from "react";
import * as Y from "yjs";
import { useCollabSession } from "@/components/editor/collab-session";
import { SheetEditor } from "@/components/sheet/sheet-editor";
import { useReadOnly } from "@/components/read-only/read-only-context";
import { isSheetDocEmpty, seedSheetDoc } from "@/lib/collab/sheet";
import { buildDocName } from "@/lib/collab/registry";
import { parseSheetContent } from "@/lib/sheet/sheet-model";
import { NoteFullscreenShell } from "./note-fullscreen-shell";
import type { NoteEditorSharedProps } from "./note-editor-types";

/** Doc locale seminato da un contenuto, per la sola lettura a sidecar giù. */
function useLocalSheetDoc(content: string): Y.Doc {
  const [doc] = useState(() => {
    const d = new Y.Doc();
    seedSheetDoc(d, parseSheetContent(content));
    return d;
  });
  return doc;
}

function LocalSheet({ content, editable }: { content: string; editable: boolean }) {
  const doc = useLocalSheetDoc(content);
  return <SheetEditor ydoc={doc} editable={editable} />;
}

/**
 * Editor a tutto schermo per le note SHEET (BOARD-46), nel guscio comune
 * delle note a tutto schermo. Il foglio è un doc Yjs condiviso dal sidecar
 * (seminato da Note.content al primo accesso); a sidecar giù resta in sola
 * lettura, come il canvas: al ritorno del sidecar vincerebbe il suo doc e le
 * modifiche fatte intanto andrebbero perse.
 */
export function NoteSheetPage(props: NoteEditorSharedProps) {
  const { note, canEdit } = props;
  const { readOnly } = useReadOnly();
  const editable = canEdit && !readOnly;

  const contentRef = useRef(note.content);
  contentRef.current = note.content;
  const onFirstSynced = useCallback((ydoc: Y.Doc) => {
    if (isSheetDocEmpty(ydoc)) seedSheetDoc(ydoc, parseSheetContent(contentRef.current));
  }, []);
  const session = useCollabSession({ docName: buildDocName("sheet", note.id), onFirstSynced });
  const isCollab = session.mode === "collab" && session.provider && session.user;

  return (
    <NoteFullscreenShell {...props} session={session} untitledLabel="Foglio senza titolo">
      {() =>
        isCollab ? (
          <SheetEditor ydoc={session.ydoc} editable={editable} provider={session.provider} />
        ) : (
          <LocalSheet content={note.content} editable={false} />
        )
      }
    </NoteFullscreenShell>
  );
}
