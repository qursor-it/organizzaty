"use server";

import { requireUser } from "@/lib/auth";
import type { NoteType } from "@/modules/notes/note.types";
import { messageFromError } from "@/lib/errors";
import {
  assignNoteTask,
  searchNotesForTaskPicker,
  unlinkNoteTask,
} from "@/modules/notes/note.service";

export type TaskNoteResult = { ok: true } | { ok: false; error: string };

/**
 * Risultato del picker: oltre a id/title/content (che servono all'attach
 * ottimistico del pannello) porta cliente e progetto, senza i quali due note
 * omonime di clienti diversi sarebbero indistinguibili in fase di collegamento.
 */
export interface TaskNoteSearchResult {
  id: string;
  title: string | null;
  type: NoteType;
  content: string;
  clientName: string | null;
  projectName: string | null;
}

/**
 * Cerca note per il picker "collega nota esistente" nell'edit task: il service
 * cerca su titolo, contenuto, nome cliente e nome progetto e tronca a 8
 * risultati.
 */
export async function searchNotesForTaskAction(
  query: string,
): Promise<TaskNoteSearchResult[]> {
  // Query vuota: nessun round-trip al service, che la scarterebbe comunque
  // (`q` richiede almeno un carattere dopo il trim).
  if (!query.trim()) return [];
  const actor = await requireUser();
  const notes = await searchNotesForTaskPicker(actor, { q: query });
  return notes.map((n) => ({
    id: n.id,
    title: n.title,
    type: n.type,
    content: n.content,
    clientName: n.clientName,
    projectName: n.projectName,
  }));
}

/** Collega una nota esistente a un task. */
export async function attachNoteToTaskAction(
  noteId: string,
  taskId: string,
): Promise<TaskNoteResult> {
  try {
    const actor = await requireUser();
    await assignNoteTask(actor, { id: noteId, taskId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}

/** Scollega una nota da QUESTO task (la nota resta, così come i suoi altri collegamenti). */
export async function unlinkNoteFromTaskAction(
  noteId: string,
  taskId: string,
): Promise<TaskNoteResult> {
  try {
    const actor = await requireUser();
    await unlinkNoteTask(actor, { id: noteId, taskId });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageFromError(error) };
  }
}
