"use client";

import * as React from "react";
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Icona/avatar opzionale, mostrata prima del label sia nel trigger che nella lista. */
  icon?: React.ReactNode;
}

/**
 * Select con ricerca (Popover + Command). Sostituto drop-in di <Select> per
 * liste lunghe. Il filtro è manuale (shouldFilter=false): cmdk filtra/dedup
 * per `value`, che qui è l'id — usare il label collide se due opzioni hanno
 * lo stesso nome.
 */
export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "Seleziona…",
  searchPlaceholder = "Cerca…",
  emptyText = "Nessun risultato.",
  name,
  id,
  "aria-label": ariaLabel,
  className,
  disabled,
  onCreate,
}: {
  options: ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Se presente, monta un <input type="hidden"> per la partecipazione a form nativi. */
  name?: string;
  id?: string;
  "aria-label"?: string;
  className?: string;
  disabled?: boolean;
  /**
   * Se presente offre "Crea «testo digitato»" quando la ricerca non trova un
   * nome identico. Ritorna true se l'entità è stata creata e selezionata
   * (false → il popover resta aperto).
   */
  onCreate?: (label: string) => Promise<boolean>;
}) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const listId = React.useId();
  const [creating, startCreate] = React.useTransition();

  const selected = options.find((o) => o.value === value);
  const filtered = search.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()))
    : options;
  const term = search.trim();
  const canCreate =
    !!onCreate &&
    term.length > 0 &&
    !options.some((o) => o.label.toLowerCase() === term.toLowerCase());

  function create() {
    if (!onCreate || creating) return;
    startCreate(async () => {
      if (await onCreate(term)) {
        setOpen(false);
        setSearch("");
      }
    });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
      // modal: senza, dentro un Dialog lo scroll-lock del dialog blocca la
      // rotella sulla lista (il popover è in un portal fuori dal dialog) e si
      // scrolla solo trascinando la scrollbar.
      modal={true}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={listId}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50",
            !selected && "text-muted-foreground",
            className,
          )}
        >
          <span className="line-clamp-1 flex items-center gap-2">
            {selected ? (
              <>
                {selected.icon}
                <span className="truncate">{selected.label}</span>
              </>
            ) : (
              placeholder
            )}
          </span>
          <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] p-0"
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList id={listId}>
            {canCreate ? null : <CommandEmpty>{emptyText}</CommandEmpty>}
            {canCreate ? (
              <CommandGroup>
                <CommandItem value="__create__" onSelect={create} disabled={creating}>
                  <PlusIcon className="size-4" aria-hidden />
                  {creating ? "Creazione…" : `Crea «${term}»`}
                </CommandItem>
              </CommandGroup>
            ) : null}
            <CommandGroup>
              {filtered.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={(v) => {
                    onValueChange(v === value ? value : v);
                    setOpen(false);
                    setSearch("");
                  }}
                >
                  <CheckIcon
                    className={cn(
                      "size-4",
                      value === option.value ? "opacity-100" : "opacity-0",
                    )}
                  />
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
      {name ? <input type="hidden" name={name} value={value} /> : null}
    </Popover>
  );
}
