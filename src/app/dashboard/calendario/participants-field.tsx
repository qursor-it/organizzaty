"use client";

import * as React from "react";
import { Mail, Plus, X } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { initials, userColor } from "@/lib/user-color";
import { displayUserName } from "@/lib/user-name";
import { cn } from "@/lib/utils";
import { isValidEmail, shortName, truncateEmail } from "./participants-field-utils";

/** Chip pillola, condivisa da interni ed esterni (cambia solo l'avatar dentro). */
const CHIP_CLASS =
  "inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-1.5 pl-0.5 text-xs font-medium";
const CHIP_REMOVE_CLASS =
  "flex size-3.5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40";

/**
 * Campo "Con chi" unificato: una riga di chip (interni con avatar iniziali,
 * poi esterni con badge "@") più una chip tratteggiata "+ Aggiungi" che apre
 * un Popover/Command con ricerca nel team e, se il testo digitato è
 * un'email valida, una voce d'azione per invitarla come esterno. Sostituisce
 * la UX di `InteressatiFields` (dropdown-with-count + input email separato)
 * mantenendone il contratto di submit: stessi name di hidden input
 * (`participantIds` / `externalGuestEmails`), così lo swap nel dialog non
 * tocca le server action che li leggono via `formData.getAll(...)`.
 */
export function ParticipantsField({
  users,
  names,
  participantIds,
  onParticipantIdsChange,
  externalEmails,
  onExternalEmailsChange,
  idPrefix,
  className,
}: {
  users: { id: string; name: string }[];
  /** Nomi risolti anche per chi e' disattivato: chi manca da qui e da `users` e' un ex membro. */
  names?: Record<string, string>;
  participantIds: string[];
  onParticipantIdsChange: (ids: string[]) => void;
  externalEmails: string[];
  onExternalEmailsChange: (emails: string[]) => void;
  idPrefix: string;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const nameById = React.useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);

  function toggleUser(id: string) {
    onParticipantIdsChange(
      participantIds.includes(id)
        ? participantIds.filter((x) => x !== id)
        : [...participantIds, id],
    );
  }

  function removeUser(id: string) {
    onParticipantIdsChange(participantIds.filter((x) => x !== id));
  }

  function removeEmail(email: string) {
    onExternalEmailsChange(externalEmails.filter((e) => e !== email));
  }

  function inviteExternal(email: string) {
    if (!externalEmails.includes(email)) onExternalEmailsChange([...externalEmails, email]);
    // Il popover resta aperto (niente setOpen(false)): si può continuare a
    // scegliere altre persone senza riaprirlo ogni volta.
    setQuery("");
  }

  const trimmedQuery = query.trim();
  const filteredUsers = trimmedQuery
    ? users.filter((u) => u.name.toLowerCase().includes(trimmedQuery.toLowerCase()))
    : users;
  const canInvite = isValidEmail(trimmedQuery) && !externalEmails.includes(trimmedQuery);

  return (
    <div
      role="group"
      aria-label="Partecipanti"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {participantIds.map((id) => {
        const name = displayUserName(names?.[id] ?? nameById.get(id));
        return (
          <React.Fragment key={id}>
            <input type="hidden" name="participantIds" value={id} />
            <span className={CHIP_CLASS} title={name}>
              <span
                aria-hidden
                style={{ backgroundColor: userColor(id) }}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-micro font-semibold text-white"
              >
                {initials(name)}
              </span>
              {shortName(name)}
              <button
                type="button"
                onClick={() => removeUser(id)}
                aria-label={`Rimuovi ${name}`}
                className={CHIP_REMOVE_CLASS}
              >
                <X className="size-3" />
              </button>
            </span>
          </React.Fragment>
        );
      })}

      {externalEmails.map((email) => (
        <React.Fragment key={email}>
          <input type="hidden" name="externalGuestEmails" value={email} />
          <span className={CHIP_CLASS} title={email}>
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-micro font-semibold text-white"
            >
              @
            </span>
            {truncateEmail(email)}
            <button
              type="button"
              onClick={() => removeEmail(email)}
              aria-label={`Rimuovi ${email}`}
              className={CHIP_REMOVE_CLASS}
            >
              <X className="size-3" />
            </button>
          </span>
        </React.Fragment>
      ))}

      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        // Senza modal, dentro un Dialog/Sheet lo scroll-lock del contenitore
        // blocca la rotella sulla lista (il popover è in un portal fuori dal
        // dialog) — stessa scelta di combobox.tsx.
        modal
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            id={`${idPrefix}-participants-add`}
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-input px-2.5 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-primary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <Plus className="size-3" />
            Aggiungi
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={cn("w-[320px] p-0", isMobile && "w-[calc(100vw-2rem)] max-w-sm")}
        >
          <Command shouldFilter={false}>
            <CommandInput
              id={`${idPrefix}-participants-search`}
              placeholder="Cerca nel team o scrivi un'email…"
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              <CommandEmpty>Nessun risultato.</CommandEmpty>

              {filteredUsers.length > 0 ? (
                <CommandGroup heading="Team">
                  {filteredUsers.map((u) => {
                    const checked = participantIds.includes(u.id);
                    return (
                      <CommandItem
                        key={u.id}
                        value={u.id}
                        onSelect={() => toggleUser(u.id)}
                        className={cn("gap-2.5", isMobile && "h-11 text-base")}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleUser(u.id)}
                          tabIndex={-1}
                          aria-hidden
                          className="pointer-events-none"
                        />
                        <span
                          aria-hidden
                          style={{ backgroundColor: userColor(u.id) }}
                          className="flex size-5 shrink-0 items-center justify-center rounded-full text-micro font-semibold text-white"
                        >
                          {initials(u.name)}
                        </span>
                        <span className="truncate">{u.name}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ) : null}

              {canInvite ? (
                <CommandGroup>
                  <CommandItem
                    value={`invite:${trimmedQuery}`}
                    onSelect={() => inviteExternal(trimmedQuery)}
                    className={cn("gap-2.5 text-muted-foreground", isMobile && "h-11 text-base")}
                  >
                    <Mail className="size-4 shrink-0" />
                    <span className="truncate">
                      Invita <span className="font-medium text-foreground">{trimmedQuery}</span>{" "}
                      come esterno
                    </span>
                  </CommandItem>
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
