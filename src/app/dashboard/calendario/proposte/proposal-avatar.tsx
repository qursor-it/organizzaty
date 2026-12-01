"use client";

import { displayUserName } from "@/lib/user-name";
import { initials, userColor } from "@/lib/user-color";
import { cn } from "@/lib/utils";

/**
 * Pila di avatar sovrapposti (iniziali + colore utente) per elencare in poco
 * spazio chi ha votato/è coinvolto in una proposta. Condivisa dalla tabella
 * elenco, dal dettaglio e dal dialog di voto — stessa identità visiva
 * (initials/userColor) usata dal resto del calendario.
 */
export function ProposalAvatarStack({
  userIds,
  users,
  names,
  size = "sm",
  max = 4,
}: {
  userIds: string[];
  users: { id: string; name: string }[];
  /** Nomi da `resolveUserNames` (anche di chi e' disattivato): se ci sono, chi manca e' un ex membro. */
  names?: Record<string, string>;
  size?: "xs" | "sm";
  max?: number;
}) {
  if (userIds.length === 0) return null;
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  const visible = userIds.slice(0, max);
  const overflow = userIds.length - visible.length;
  const dim = size === "xs" ? "size-5 text-micro" : "size-6 text-micro";

  return (
    <span className="flex items-center">
      {visible.map((id) => {
        const name = names ? displayUserName(names[id] ?? nameById.get(id)) : displayUserName(nameById.get(id));
        return (
          <span
            key={id}
            title={name}
            style={{ backgroundColor: userColor(id) }}
            className={cn(
              "-mr-1.5 flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-background font-semibold text-white",
              dim,
            )}
          >
            {initials(name)}
          </span>
        );
      })}
      {overflow > 0 ? (
        <span
          className={cn(
            "-mr-1.5 flex shrink-0 items-center justify-center rounded-full border-[1.5px] border-background bg-muted-foreground font-semibold text-white",
            dim,
          )}
        >
          +{overflow}
        </span>
      ) : null}
    </span>
  );
}
