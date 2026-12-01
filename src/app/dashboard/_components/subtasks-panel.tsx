"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { GripVertical, Plus, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  addSubtaskAction,
  deleteSubtaskAction,
  renameSubtaskAction,
  reorderSubtasksAction,
  toggleSubtaskAction,
} from "./subtasks-actions";

export interface SubtaskView {
  id: string;
  title: string;
  done: boolean;
}

/**
 * Checklist subtask di un task: quick-add inline (Invio), toggle fatto,
 * rename inline, delete, riordino drag & drop (HTML5 nativo). Stato locale
 * ottimistico con rollback sull'errore — i dati mostrati sono sempre quelli
 * appena salvati, nessun router.refresh() necessario.
 */
export interface SubtasksPanelHandle {
  focusNewInput: () => void;
}

export const SubtasksPanel = forwardRef<SubtasksPanelHandle, {
  taskId: string;
  subtasks: SubtaskView[];
  /**
   * Richiamata dopo ogni modifica riuscita. La usa il modal della kanban, i
   * cui dati vivono in stato client: senza, i conteggi in testa alla sezione
   * resterebbero quelli caricati all'apertura.
   */
  onChanged?: () => void;
}>(function SubtasksPanel({ taskId, subtasks, onChanged }, ref) {
  const [items, setItems] = useState<SubtaskView[]>(subtasks);
  const [newTitle, setNewTitle] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const addInputRef = useRef<HTMLInputElement>(null);
  // Ordine al pointer-down del drag: per inviare/ripristinare a fine drag.
  const dragStartOrderRef = useRef<SubtaskView[] | null>(null);

  useEffect(() => setItems(subtasks), [subtasks]);

  useImperativeHandle(ref, () => ({
    focusNewInput: () => {
      addInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      addInputRef.current?.focus();
    },
  }));

  function handleAdd() {
    const title = newTitle.trim();
    if (!title) return;
    setNewTitle(""); // svuota subito: inserimenti a raffica
    const tempId = `temp-${Date.now()}`;
    setItems((prev) => [...prev, { id: tempId, title, done: false }]);
    startTransition(async () => {
      const res = await addSubtaskAction(taskId, title);
      if (res.ok) {
        setItems((prev) =>
          prev.map((s) => (s.id === tempId ? { ...res.subtask } : s)),
        );
        onChanged?.();
      } else {
        setItems((prev) => prev.filter((s) => s.id !== tempId));
        toast.error(res.error);
      }
    });
  }

  function handleToggle(id: string, done: boolean) {
    const prev = items;
    setItems(items.map((s) => (s.id === id ? { ...s, done } : s)));
    startTransition(async () => {
      const res = await toggleSubtaskAction(id, done);
      if (!res.ok) {
        setItems(prev);
        toast.error(res.error);
        return;
      }
      onChanged?.();
    });
  }

  function handleRename(id: string, title: string) {
    const prev = items;
    setItems(items.map((s) => (s.id === id ? { ...s, title } : s)));
    startTransition(async () => {
      const res = await renameSubtaskAction(id, title);
      if (!res.ok) {
        setItems(prev);
        toast.error(res.error);
        return;
      }
      onChanged?.();
    });
  }

  function handleDelete(id: string) {
    const prev = items;
    setItems(items.filter((s) => s.id !== id));
    startTransition(async () => {
      const res = await deleteSubtaskAction(id);
      if (!res.ok) {
        setItems(prev);
        toast.error(res.error);
        return;
      }
      onChanged?.();
    });
  }

  function handleDragOver(overId: string) {
    if (!dragId || dragId === overId) return;
    setItems((prev) => {
      const from = prev.findIndex((s) => s.id === dragId);
      const to = prev.findIndex((s) => s.id === overId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }

  function handleDragEnd() {
    const started = dragStartOrderRef.current;
    dragStartOrderRef.current = null;
    setDragId(null);
    if (!started) return;
    // Invia solo se l'ordine è cambiato davvero.
    const before = started.map((s) => s.id).join("|");
    setItems((current) => {
      const after = current.map((s) => s.id).join("|");
      if (after !== before) {
        const orderedIds = current.map((s) => s.id);
        startTransition(async () => {
          const res = await reorderSubtasksAction(taskId, orderedIds);
          if (!res.ok) {
            setItems(started);
            toast.error(res.error);
            return;
          }
          onChanged?.();
        });
      }
      return current;
    });
  }

  const doneCount = items.filter((s) => s.done).length;

  return (
    <div className="flex flex-col gap-1">
      {items.length > 0 ? (
        <p className="px-1 text-xs text-muted-foreground">
          {doneCount}/{items.length} completati
        </p>
      ) : null}

      <ul className="flex flex-col">
        {items.map((s) => (
          <SubtaskRow
            key={s.id}
            subtask={s}
            pending={s.id.startsWith("temp-")}
            dragging={dragId === s.id}
            onToggle={(done) => handleToggle(s.id, done)}
            onRename={(title) => handleRename(s.id, title)}
            onDelete={() => handleDelete(s.id)}
            onDragStart={() => {
              dragStartOrderRef.current = items;
              setDragId(s.id);
            }}
            onDragOver={() => handleDragOver(s.id)}
            onDragEnd={handleDragEnd}
          />
        ))}
      </ul>

      <div className="flex items-center gap-2 px-1 pt-1">
        <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <Input
          ref={addInputRef}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="Aggiungi subtask… (Invio)"
          aria-label="Nuovo subtask"
          className="h-8 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
        />
      </div>
    </div>
  );
});

function SubtaskRow({
  subtask,
  pending,
  dragging,
  onToggle,
  onRename,
  onDelete,
  onDragStart,
  onDragOver,
  onDragEnd,
}: {
  subtask: SubtaskView;
  pending: boolean;
  dragging: boolean;
  onToggle: (done: boolean) => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(subtask.title);

  function commitRename() {
    setEditing(false);
    const title = draft.trim();
    if (!title || title === subtask.title) {
      setDraft(subtask.title);
      return;
    }
    onRename(title);
  }

  return (
    <li
      draggable={!editing && !pending}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "group flex items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-muted/60",
        dragging && "opacity-50",
        pending && "opacity-60",
      )}
    >
      <GripVertical
        className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground/40 opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden
      />
      <Checkbox
        checked={subtask.done}
        onCheckedChange={(v) => onToggle(v === true)}
        disabled={pending}
        aria-label={subtask.title}
      />
      {editing ? (
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") {
              setDraft(subtask.title);
              setEditing(false);
            }
          }}
          className="h-7 flex-1 px-1"
          autoFocus
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            if (!pending) {
              setDraft(subtask.title);
              setEditing(true);
            }
          }}
          className={cn(
            "min-w-0 flex-1 truncate rounded px-1 text-left text-sm",
            subtask.done && "text-muted-foreground line-through",
          )}
          title="Clicca per rinominare"
        >
          {subtask.title}
        </button>
      )}
      <button
        type="button"
        onClick={onDelete}
        disabled={pending}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover:opacity-100"
        aria-label={`Elimina ${subtask.title}`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}
