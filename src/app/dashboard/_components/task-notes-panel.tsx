"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { FileText, Search, X } from "lucide-react";
import type { NoteType } from "@/modules/notes/note.types";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { noteHref } from "@/app/dashboard/note/note-utils";
import {
  attachNoteToTaskAction,
  searchNotesForTaskAction,
  unlinkNoteFromTaskAction,
  type TaskNoteSearchResult,
} from "./task-notes-actions";

export interface TaskNoteView {
  id: string;
  title: string | null;
  type: NoteType;
  content: string;
}

function noteLabel(n: { title: string | null; type: NoteType; content: string }): string {
  if (n.title) return n.title;
  // Canvas e foglio hanno JSON nel contenuto: niente estratto, solo il tipo.
  if (n.type === "CANVAS") return "Canvas senza titolo";
  if (n.type === "SHEET") return "Foglio senza titolo";
  const plain = n.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return plain.slice(0, 60) || "Nota senza titolo";
}

/**
 * Contesto del risultato: cliente e progetto uniti da " · ". È la riga che
 * rende riconoscibile la nota da collegare — il solo titolo non basta, perché
 * note come "Brief" o "Riunione" esistono identiche su clienti diversi.
 * Vuoto (niente riga) se la nota non è agganciata né a un cliente né a un
 * progetto: meglio nessuna riga che una riga vuota sotto il titolo.
 */
function noteContext(n: TaskNoteSearchResult): string {
  return [n.clientName, n.projectName].filter(Boolean).join(" · ");
}

/**
 * Note collegate a un task: lista con scollega + ricerca (debounce) per
 * agganciarne una già esistente — la ricerca gira lato server su nome,
 * contenuto, cliente e progetto. Stesso pattern di SubtasksPanel (stato
 * locale ottimistico con rollback sull'errore, nessun router.refresh()
 * necessario) — a differenza dei subtask, qui non si creano nuove note, solo
 * si collegano/scollegano note già presenti nella board Note.
 *
 * I risultati vivono in un Popover (Radix, in portal): un semplice div
 * `absolute` qui sarebbe stato tagliato dal contenitore `overflow-y-auto`
 * della sidebar quando la sezione "Note collegate" cade in fondo — bug reale
 * osservato su viewport più bassi (il menu appariva troncato/inclickabile).
 */
export function TaskNotesPanel({
  taskId,
  notes,
  onChanged,
}: {
  taskId: string;
  notes: TaskNoteView[];
  /**
   * Richiamata dopo ogni modifica riuscita. La usa il modal della kanban, i
   * cui dati vivono in stato client: senza, i conteggi in testa alla sezione
   * resterebbero quelli caricati all'apertura.
   */
  onChanged?: () => void;
}) {
  const [items, setItems] = useState<TaskNoteView[]>(notes);
  useEffect(() => setItems(notes), [notes]);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TaskNoteSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [, startTransition] = useTransition();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function scheduleSearch(q: string) {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!q.trim()) {
      setResults([]);
      return;
    }
    timerRef.current = setTimeout(async () => {
      setSearching(true);
      const res = await searchNotesForTaskAction(q);
      setSearching(false);
      setResults(res.filter((r) => !items.some((n) => n.id === r.id)));
    }, 300);
  }

  function handleAttach(note: TaskNoteSearchResult) {
    setOpen(false);
    setQuery("");
    setResults([]);
    const prev = items;
    setItems((cur) => [...cur, { id: note.id, title: note.title, type: note.type, content: note.content }]);
    startTransition(async () => {
      const res = await attachNoteToTaskAction(note.id, taskId);
      if (!res.ok) {
        setItems(prev);
        toast.error(res.error);
        return;
      }
      onChanged?.();
    });
  }

  function handleUnlink(noteId: string) {
    const prev = items;
    setItems((cur) => cur.filter((n) => n.id !== noteId));
    startTransition(async () => {
      const res = await unlinkNoteFromTaskAction(noteId, taskId);
      if (!res.ok) {
        setItems(prev);
        toast.error(res.error);
        return;
      }
      onChanged?.();
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      {items.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">Nessuna nota collegata.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((n) => (
            <li
              key={n.id}
              className="group flex items-center gap-2 rounded-md border bg-background/60 px-2 py-1.5 text-xs"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <Link
                href={noteHref(n.id)}
                className="min-w-0 flex-1 truncate hover:underline"
                title={noteLabel(n)}
              >
                {noteLabel(n)}
              </Link>
              <button
                type="button"
                onClick={() => handleUnlink(n.id)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover:opacity-100"
                aria-label={`Scollega ${noteLabel(n)}`}
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <Popover open={open && query.trim().length > 0} onOpenChange={setOpen} modal={false}>
        <PopoverAnchor asChild>
          <div className="flex items-center gap-2 px-1 pt-1">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
                scheduleSearch(e.target.value);
              }}
              onFocus={() => {
                if (query.trim()) setOpen(true);
              }}
              placeholder="Cerca per nome, cliente o progetto…"
              aria-label="Cerca nota per nome, cliente o progetto"
              className="h-8 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="w-[var(--radix-popover-trigger-width)] max-h-56 overflow-y-auto p-1"
        >
          {searching ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">Ricerca…</p>
          ) : results.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">Nessuna nota trovata.</p>
          ) : (
            results.map((r) => {
              const context = noteContext(r);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleAttach(r)}
                  className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                >
                  {/* Icona ancorata in alto: il risultato è alto due righe
                      quando la nota ha cliente o progetto. */}
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate">{noteLabel(r)}</span>
                    {context ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {context}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
