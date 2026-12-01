"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CheckIcon, ExternalLink, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_FG_CLASS } from "@/lib/status-badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

export interface Option {
  id: string;
  name: string;
}

/**
 * Segmento di breadcrumb cliccabile — chip che apre un popover con ricerca per
 * riassegnare il valore (v. TaskBreadcrumb, che l'ha introdotto per
 * Workspace/Cliente/Progetto del task). Estratto qui perché riusato anche
 * dalla top bar della nota (progetto) — presentazionale: il salvataggio è del
 * chiamante via `onSelect`.
 */
export function BreadcrumbSegment({
  value,
  label,
  placeholder,
  options,
  href,
  searchPlaceholder,
  onSelect,
  onCreate,
  warnWhenEmpty,
}: {
  value: Option | null;
  label: string;
  placeholder: string;
  options: Option[];
  href?: string;
  searchPlaceholder: string;
  onSelect: (id: string) => void;
  /**
   * Se presente, il segmento offre "Crea «testo digitato»" quando la ricerca
   * non trova un nome identico. Deve creare l'entità e ritornare true se
   * l'ha selezionata (false/errore → il popover resta aperto).
   */
  onCreate?: (name: string) => Promise<boolean>;
  /** Vuoto = dato mancante da compilare: chip in tono warning invece che muted. */
  warnWhenEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, startCreate] = useTransition();

  const term = search.trim();
  const filtered = term
    ? options.filter((o) => o.name.toLowerCase().includes(term.toLowerCase()))
    : options;
  // "Crea" solo con un testo digitato che non coincide già con un'opzione.
  const canCreate =
    !!onCreate &&
    term.length > 0 &&
    !options.some((o) => o.name.toLowerCase() === term.toLowerCase());

  function pick(id: string) {
    setOpen(false);
    setSearch("");
    onSelect(id);
  }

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
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSearch("");
      }}
      // modal: senza, dentro un Dialog lo scroll-lock del dialog blocca la
      // rotella/trackpad sulla lista — il popover è in un portal fuori dal
      // dialog — e si scrolla solo trascinando la scrollbar (v. Combobox).
      modal={true}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={value ? `Cambia ${label}: ${value.name}` : `Assegna ${label}`}
          className={cn(
            "max-w-44 truncate rounded px-1.5 py-0.5 text-xs transition-colors hover:bg-muted hover:text-foreground",
            value
              ? "text-muted-foreground"
              : warnWhenEmpty
                ? cn("border border-dashed border-amber-500/60", TONE_FG_CLASS.warning)
                : "border border-dashed border-muted-foreground/40 text-muted-foreground/60",
          )}
        >
          {value ? value.name : placeholder}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={search} onValueChange={setSearch} />
          <CommandList>
            {/* Con "Crea" disponibile la lista vuota non è un vicolo cieco:
                l'azione di creazione resta comunque visibile sotto. */}
            {canCreate ? null : <CommandEmpty>Nessun risultato.</CommandEmpty>}
            {canCreate ? (
              <CommandGroup>
                <CommandItem value="__create__" onSelect={create} disabled={creating}>
                  <Plus className="h-4 w-4" aria-hidden />
                  {creating ? "Creazione…" : `Crea «${term}»`}
                </CommandItem>
              </CommandGroup>
            ) : null}
            <CommandGroup>
              <CommandItem value="__none__" onSelect={() => pick("")}>
                <span className="text-muted-foreground">Nessuno</span>
              </CommandItem>
              {filtered.map((o) => (
                <CommandItem key={o.id} value={o.id} onSelect={() => pick(o.id)}>
                  {o.name}
                  {value?.id === o.id ? <CheckIcon className="ml-auto h-4 w-4" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {href && value ? (
          <div className="border-t p-1">
            <Link
              href={href}
              className="flex items-center gap-1.5 rounded px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ExternalLink className="h-3 w-3" aria-hidden />
              Apri {value.name}
            </Link>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
