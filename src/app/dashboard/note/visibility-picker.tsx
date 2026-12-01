"use client";

import { Globe, Lock, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface VisibilityValue {
  isPublic: boolean;
  allowedViewerIds: string[];
}

/**
 * Controllo di visibilità condiviso tra nota e cartella: toggle Pubblica/Privata
 * + (se privata) multi-select degli utenti autorizzati. Componente controllato:
 * emette `onChange` a ogni modifica, il chiamante gestisce l'autosave.
 *
 * In sola lettura (`canEdit=false`, es. non-creatore) mostra solo un badge di
 * stato senza controlli.
 */
export function VisibilityPicker({
  value,
  users,
  canEdit,
  onChange,
  disabled = false,
}: {
  value: VisibilityValue;
  users: { id: string; name: string }[];
  canEdit: boolean;
  onChange: (next: VisibilityValue) => void;
  disabled?: boolean;
}) {
  const { isPublic, allowedViewerIds } = value;
  const selected = new Set(allowedViewerIds);

  if (!canEdit) {
    return (
      <span className="flex items-center gap-1.5 px-2 text-sm text-muted-foreground">
        {isPublic ? (
          <>
            <Globe className="size-3.5" /> Pubblica
          </>
        ) : (
          <>
            <Lock className="size-3.5" /> Privata
            {allowedViewerIds.length > 0 ? ` · ${allowedViewerIds.length} condivisa` : null}
          </>
        )}
      </span>
    );
  }

  function setPublic(next: boolean) {
    onChange({ isPublic: next, allowedViewerIds });
  }

  function toggleViewer(id: string) {
    const nextSet = new Set(selected);
    if (nextSet.has(id)) nextSet.delete(id);
    else nextSet.add(id);
    onChange({ isPublic, allowedViewerIds: [...nextSet] });
  }

  const selectedNames = users
    .filter((u) => selected.has(u.id))
    .map((u) => u.name);

  return (
    <div className="space-y-2">
      {/* Segmented Privata / Pubblica */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={!isPublic}
          onClick={() => setPublic(false)}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
            !isPublic
              ? "bg-background text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Lock className="size-3.5" /> Privata
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={isPublic}
          onClick={() => setPublic(true)}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
            isPublic
              ? "bg-background text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Globe className="size-3.5" /> Pubblica
        </button>
      </div>

      {isPublic ? (
        <p className="px-0.5 text-xs text-muted-foreground">Visibile a tutto il team.</p>
      ) : (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              className="h-8 w-full justify-start font-normal"
            >
              <Users className="mr-2 size-3.5" />
              {selected.size > 0
                ? `${selected.size} ${selected.size === 1 ? "persona" : "persone"}`
                : "Solo io"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-72 w-64 overflow-y-auto">
            <DropdownMenuLabel>Condividi con</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {users.length === 0 ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">Nessun altro utente</div>
            ) : (
              users.map((u) => (
                <DropdownMenuCheckboxItem
                  key={u.id}
                  checked={selected.has(u.id)}
                  onCheckedChange={() => toggleViewer(u.id)}
                  onSelect={(e) => e.preventDefault()}
                >
                  {u.name}
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {!isPublic && selectedNames.length > 0 ? (
        <p className="line-clamp-2 px-0.5 text-xs text-muted-foreground">
          {selectedNames.join(", ")}
        </p>
      ) : null}
    </div>
  );
}
