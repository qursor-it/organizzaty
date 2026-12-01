"use client";

import { NoteEditor } from "@/app/dashboard/note/note-editor";
import { CollabEditor } from "@/components/editor/collab-editor";
import type { ImageUploadConfig } from "@/components/editor/image-upload-plugin";
import { buildDocName } from "@/lib/collab/registry";

interface RichFieldStyleProps {
  placeholder?: string;
  className?: string;
  editorClassName?: string;
  minHeightPx?: number;
  imageUpload?: ImageUploadConfig;
}

interface RichFieldCreateProps extends RichFieldStyleProps {
  mode: "create";
  /** Nome del campo hidden-input inviato con il form. */
  name: string;
  defaultValue?: string;
  onChange?: (html: string) => void;
}

interface RichFieldEditProps extends RichFieldStyleProps {
  mode: "edit";
  /** Nome dell'entità nel registro collaborativo (vedi lib/collab/registry.ts). */
  entity: string;
  id: string;
  /** Segmento di campo nel docName, es. "description" per task/project. */
  field?: string;
  editable?: boolean;
  /**
   * Valore CORRENTE della colonna DB per questo campo: richiesto esplicitamente
   * (non opzionale) così ogni chiamante è costretto a passare il dato reale,
   * necessario sia per il seeding client-side del documento Yjs sia come
   * contenuto dell'editor di fallback quando il sidecar/WS non è raggiungibile
   * (vedi CollabEditor). Passare "" se il campo è vuoto/nullo lato DB.
   */
  fallbackValue: string;
  /** Nome del campo hidden-input in modalità fallback: default `field` se
   * presente, altrimenti "content" (vedi CollabEditor). */
  fallbackName?: string;
  /** Modifiche nell'editor di fallback (WS giù): obbligatoria per i
   * contenitori con autosave a FormData manuale — vedi CollabEditorProps. */
  onFallbackChange?: (html: string) => void;
}

export type RichFieldProps = RichFieldCreateProps | RichFieldEditProps;

/**
 * Wrapper generico tra le due modalità di editing rich-text dell'app:
 *
 * - `mode="create"`: nessun id stabile ancora (entità non creata) → editor
 *   "classico" form-submitted (NoteEditor, hidden input + getHTML()).
 * - `mode="edit"`: entità già persistita → editor collaborativo realtime
 *   (CollabEditor, Yjs + Hocuspocus) il cui contenuto è salvato live dal
 *   sidecar, non dal form.
 *
 * Pensato per essere riusato da altri moduli oltre alle note (task, project,
 * ecc. — Fase 2): per questo `entity`/`field` sono stringhe libere, non solo
 * "note".
 */
export function RichField(props: RichFieldProps) {
  if (props.mode === "create") {
    return (
      <NoteEditor
        name={props.name}
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        className={props.className}
        editorClassName={props.editorClassName}
        minHeightPx={props.minHeightPx}
        onChange={props.onChange}
        imageUpload={props.imageUpload}
      />
    );
  }

  return (
    <CollabEditor
      docName={buildDocName(props.entity, props.id, props.field)}
      placeholder={props.placeholder}
      editable={props.editable}
      className={props.className}
      editorClassName={props.editorClassName}
      minHeightPx={props.minHeightPx}
      fallbackValue={props.fallbackValue}
      fallbackName={props.fallbackName ?? props.field ?? "content"}
      onFallbackChange={props.onFallbackChange}
      imageUpload={props.imageUpload}
    />
  );
}
