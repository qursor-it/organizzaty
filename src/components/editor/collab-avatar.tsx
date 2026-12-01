"use client";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { initials } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import { TONE_DOT_CLASS } from "@/lib/status-badge";


/**
 * Singolo avatar circolare (iniziali su sfondo colorato) con l'indicatore
 * "sta modificando" (ring + puntino pulsante emerald) — sobrio di proposito,
 * non deve competere visivamente col contenuto.
 *
 * Il nome (e se sta modificando) compare in un vero tooltip radix all'hover,
 * niente `title` nativo del browser (lento a comparire, non themabile).
 *
 * Condiviso tra i due cluster di presenza dell'app: quello alimentato da SSE
 * (PresenceAvatars, lista note) e quello alimentato dalla awareness Yjs
 * (dentro CollabEditor) — stessa identità visiva, fonti dati diverse.
 */
export { initials };

export function CollabAvatar({
  name,
  color,
  editing = false,
  label,
}: {
  name: string;
  color: string;
  editing?: boolean;
  /** Testo del tooltip mostrato all'hover, es. "Mario Rossi · sta modificando". */
  label: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="relative">
          <Avatar
            size="sm"
            className={cn(
              "ring-2 ring-background transition-shadow",
              // "editing": ring colorato — differenzia a colpo d'occhio da
              // "viewing" (solo l'avatar, ring neutro), oltre al puntino sotto.
              editing && "ring-emerald-500",
            )}
          >
            <AvatarFallback
              className="text-micro font-medium text-white"
              style={{ backgroundColor: color }}
            >
              {initials(name)}
            </AvatarFallback>
          </Avatar>
          {editing ? (
            <span className={cn("absolute -right-0.5 -bottom-0.5 size-2 animate-pulse rounded-full ring-1 ring-background", TONE_DOT_CLASS.success)} />
          ) : null}
        </div>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Badge "+N" per il resto del cluster oltre al limite mostrato, con tooltip
 * che elenca i nomi rimanenti. */
export function CollabAvatarOverflow({
  count,
  names,
}: {
  count: number;
  names: string[];
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex size-6 items-center justify-center rounded-full bg-muted text-micro font-medium text-muted-foreground ring-2 ring-background">
          +{count}
        </div>
      </TooltipTrigger>
      <TooltipContent>{names.join(", ")}</TooltipContent>
    </Tooltip>
  );
}
