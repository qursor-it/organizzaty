"use client";

import { useEffect, useState } from "react";
import type { CollabSession } from "@/components/editor/collab-session";
import { cn } from "@/lib/utils";
import { TONE_FG_CLASS, TONE_DOT_CLASS } from "@/lib/status-badge";

/**
 * Stato di sincronizzazione di un documento collaborativo ("salvato",
 * "salvataggio…", "riconnessione…"), per la barra degli editor a tutto
 * schermo (canvas, foglio).
 */
export function CollabSyncLabel({ session }: { session: CollabSession }) {
  // Update Yjs locali inviati ma non ancora confermati dal server: >0 mentre
  // si disegna, torna a 0 all'ack → "salvataggio…" / "salvato".
  const [pendingChanges, setPendingChanges] = useState(0);

  useEffect(() => {
    const provider = session.provider;
    if (!provider) return;
    const handler = ({ number }: { number: number }) => setPendingChanges(number);
    provider.on("unsyncedChanges", handler);
    return () => {
      provider.off("unsyncedChanges", handler);
    };
  }, [session.provider]);

  const saved = session.synced && pendingChanges === 0;
  const statusLabel = session.synced
    ? saved
      ? "salvato"
      : "salvataggio…"
    : session.connection === "connecting"
      ? "connessione…"
      : "riconnessione…";

  return (
    <span
      className={cn(
        "ml-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground",
        saved && TONE_FG_CLASS.success,
      )}
    >
      {/* Sotto `sm` il testo ("connessione…", "riconnessione…"…) non ci sta
          nella barra dell'editor a tutto schermo (v. note-fullscreen-shell.tsx):
          resta solo il pallino, il testo torna da `sm` in su, identico a prima. */}
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full sm:hidden",
          saved ? TONE_DOT_CLASS.success : TONE_DOT_CLASS.muted,
        )}
      />
      <span className="hidden sm:inline">· {statusLabel}</span>
    </span>
  );
}
