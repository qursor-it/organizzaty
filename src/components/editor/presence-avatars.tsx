"use client";

import { cn } from "@/lib/utils";
import { usePresence } from "@/components/editor/presence-provider";
import { CollabAvatar, CollabAvatarOverflow } from "@/components/editor/collab-avatar";
import type { ViewerPresence } from "@/lib/collab/presence-types";

function viewerLabel(viewer: ViewerPresence): string {
  return viewer.state === "editing" ? `${viewer.name} · sta modificando` : `${viewer.name} · sta guardando`;
}

/**
 * Avatar impilati e discreti di chi ha aperto un documento collaborativo
 * (note, e riusabile per board/altre entità collaborative — vedi Fase 3).
 *
 * Volutamente sobrio: vive sull'header di una card, non deve competere
 * visivamente col contenuto. Nessuna richiesta di rete propria: legge da
 * `usePresence` (contesto alimentato da un solo `EventSource` condiviso, vedi
 * presence-provider.tsx). Non renderizza nulla se non c'è nessuno.
 */
export function PresenceAvatars({
  docName,
  max = 3,
  className,
}: {
  docName: string;
  max?: number;
  className?: string;
}) {
  const viewers = usePresence(docName);
  if (viewers.length === 0) return null;

  // Chi sta modificando prima, poi per anzianità di connessione: la persona
  // più "rilevante" (editing) è sempre visibile anche quando si tronca a `max`.
  const sorted = [...viewers].sort((a, b) => {
    if (a.state !== b.state) return a.state === "editing" ? -1 : 1;
    return a.connectedAt - b.connectedAt;
  });
  const shown = sorted.slice(0, max);
  const overflow = sorted.length - shown.length;

  return (
    <div className={cn("flex items-center -space-x-2", className)} aria-label="Presenza sul documento">
      {shown.map((viewer) => (
        <CollabAvatar
          key={viewer.userId}
          name={viewer.name}
          color={viewer.color}
          editing={viewer.state === "editing"}
          label={viewerLabel(viewer)}
        />
      ))}
      {overflow > 0 ? (
        <CollabAvatarOverflow
          count={overflow}
          names={sorted.slice(max).map((v) => v.name)}
        />
      ) : null}
    </div>
  );
}
