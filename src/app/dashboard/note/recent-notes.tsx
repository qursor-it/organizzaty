"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { noteHref } from "./note-card-menu";

/**
 * "Aperte di recente": accesso rapido alle ultime note che l'utente ha aperto,
 * per rieditarle al volo. Persistito in localStorage per-utente (nessuna infra
 * DB): la lista è locale al browser di chi apre le note. Il click naviga
 * direttamente all'editor (`/dashboard/note/<id>`) — qui si ha solo {id,
 * title} in cache, non l'intera nota (nessun gate di visibilità lato client:
 * lo applica la rotta dell'editor al caricamento).
 */

const MAX_RECENT = 5;
const UPDATED_EVENT = "note-recent-updated";

export interface RecentNoteRef {
  id: string;
  title: string;
}

function storageKey(actorId: string): string {
  return `note:recent:${actorId}`;
}

export function readRecentNotes(actorId: string): RecentNoteRef[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(actorId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (n): n is RecentNoteRef =>
          typeof n === "object" && n !== null && typeof (n as RecentNoteRef).id === "string",
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** Registra (o promuove in testa) una nota tra le "aperte di recente". */
export function pushRecentNote(actorId: string, note: RecentNoteRef): void {
  if (typeof window === "undefined" || !actorId) return;
  try {
    const rest = readRecentNotes(actorId).filter((n) => n.id !== note.id);
    const next = [{ id: note.id, title: note.title }, ...rest].slice(0, MAX_RECENT);
    window.localStorage.setItem(storageKey(actorId), JSON.stringify(next));
    window.dispatchEvent(new Event(UPDATED_EVENT));
  } catch {
    // localStorage non disponibile (private mode/quota): la feature è best-effort.
  }
}

/**
 * Contenuto della board per la voce dell'albero "Aperte di recente": elenco
 * delle ultime note aperte da questo browser (v. doc comment sopra), come
 * righe cliccabili — stesso pattern minimale delle altre viste senza dati
 * server (nessuna data di aggiornamento/cliente disponibile qui, solo id+titolo).
 */
export function RecentNotes({ actorId }: { actorId: string }) {
  const [recent, setRecent] = useState<RecentNoteRef[]>([]);

  useEffect(() => {
    const refresh = () => setRecent(readRecentNotes(actorId));
    refresh();
    window.addEventListener(UPDATED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(UPDATED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [actorId]);

  if (recent.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 py-16 text-center">
        <p className="text-sm font-medium text-muted-foreground">
          Nessuna nota aperta di recente.
        </p>
        <p className="text-xs text-muted-foreground/70">
          Le note che apri appariranno qui per un accesso rapido.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {recent.map((n) => (
        <Link
          key={n.id}
          href={noteHref(n.id)}
          className="flex items-center gap-2 rounded-lg border bg-card p-2.5 text-sm transition-colors hover:border-foreground/20"
        >
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{n.title || "Nota senza titolo"}</span>
        </Link>
      ))}
    </div>
  );
}
