"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { useIsMobile } from "@/hooks/use-mobile";
import type { SearchResults } from "@/modules/search/search.service";
import {
  paletteOptions,
  paletteSearch,
  quickCreateClient,
  quickCreateLead,
  quickCreateNote,
  quickCreateTask,
} from "./actions";
import { buildCommands } from "./commands";
import { parseSlashInput } from "./parse";
import { QuickCreateForm } from "./quick-create-forms";
import type {
  CreateEntity,
  PaletteCommand,
  PaletteOptions,
  PalettePermissions,
  QuickCreateResult,
} from "./types";

const CMDK_CLASS =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2 [&_[cmdk-item]_svg]:h-4 [&_[cmdk-item]_svg]:w-4";

type View = { kind: "root" } | { kind: "create-form" };

const SEARCH_GROUPS: {
  key: keyof SearchResults;
  title: string;
  href: (id: string) => string;
}[] = [
  { key: "clients", title: "Clienti", href: (id) => `/dashboard/clienti/${id}` },
  { key: "leads", title: "Lead", href: (id) => `/dashboard/lead/${id}` },
  { key: "projects", title: "Progetti", href: (id) => `/dashboard/progetti/${id}` },
  { key: "quotes", title: "Preventivi", href: (id) => `/dashboard/preventivi/${id}` },
  { key: "invoices", title: "Fatture", href: (id) => `/dashboard/fatture/${id}` },
  {
    key: "communications",
    title: "Comunicazioni",
    href: (id) => `/dashboard/clienti/${id}`,
  },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

/** Filtra i comandi per il typeahead (label/keywords/slash). */
function filterCommands(
  commands: PaletteCommand[],
  query: string,
): PaletteCommand[] {
  let term = query.trim().toLowerCase();
  if (term.startsWith("/")) term = term.slice(1).split(" ")[0];
  if (!term) return commands;
  return commands.filter(
    (c) =>
      c.label.toLowerCase().includes(term) ||
      c.slash.toLowerCase().includes(term) ||
      c.keywords.some((k) => k.includes(term)),
  );
}

export function CommandPalette(perms: PalettePermissions) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const commands = useMemo(() => buildCommands(perms), [perms]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>({ kind: "root" });
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [options, setOptions] = useState<PaletteOptions | null>(null);
  const [createEntity, setCreateEntity] = useState<CreateEntity>("task");
  const [createArg, setCreateArg] = useState("");

  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);
  const optionsLoadingRef = useRef(false);

  // Scorciatoie globali: ⌘K/Ctrl+K (toggle), "/" (apre fuori dai campi testo).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "/" && !isTypingTarget(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    }
    // Apertura programmatica (es. CTA "Crea rapido" in sidebar).
    function onOpenEvent() {
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("hub:open-command-palette", onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("hub:open-command-palette", onOpenEvent);
    };
  }, []);

  // Reset alla chiusura (mantiene le opzioni in cache); precarica all'apertura.
  useEffect(() => {
    if (!open) {
      setView({ kind: "root" });
      setQuery("");
      setSearchResults(null);
      setSearching(false);
    } else {
      void ensureOptions();
    }
    // ensureOptions è stabile grazie a optionsLoadingRef + options guard
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Focus esplicito dell'input (dialog.tsx disabilita l'autofocus).
  useEffect(() => {
    if (open && view.kind === "root") {
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [open, view.kind]);

  // Ricerca globale con debounce (solo in modalità testo).
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    const isSearch = q !== "" && !q.startsWith("/");
    if (!isSearch || q.length < 2) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const id = ++seqRef.current;
    const t = setTimeout(async () => {
      // Un errore di rete non deve lasciare "Ricerca…" acceso per sempre.
      const res = await paletteSearch(q).catch(() => null);
      if (id !== seqRef.current) return;
      setSearching(false);
      setSearchResults(res?.ok ? res.results : null);
    }, 250);
    return () => clearTimeout(t);
  }, [query, open]);

  async function ensureOptions() {
    if (options || optionsLoadingRef.current) return;
    optionsLoadingRef.current = true;
    // Il flag va rilasciato anche su errore di rete: restando acceso, le
    // opzioni dei form rapidi non si caricavano più fino al refresh.
    const res = await paletteOptions()
      .catch(() => null)
      .finally(() => {
        optionsLoadingRef.current = false;
      });
    if (res?.ok) {
      setOptions(res.options);
    } else {
      toast.error("Errore nel caricamento delle opzioni");
      setView({ kind: "root" });
    }
  }

  function close() {
    setOpen(false);
  }

  function go(href: string) {
    close();
    router.push(href);
  }

  async function runOneShot(command: PaletteCommand, arg: string) {
    let res: QuickCreateResult | null = null;
    switch (command.target) {
      case "task":
        res = await quickCreateTask({ title: arg });
        break;
      case "note":
        res = await quickCreateNote({ content: arg });
        break;
      case "client":
        res = await quickCreateClient({ name: arg });
        break;
      case "lead":
        res = await quickCreateLead({ name: arg });
        break;
    }
    if (!res) return;
    if (res.ok) {
      toast.success(`${command.label} creato`);
      close();
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  function openForm(command: PaletteCommand, arg: string) {
    setCreateEntity(command.target as CreateEntity);
    setCreateArg(arg);
    setView({ kind: "create-form" });
    void ensureOptions();
  }

  function handleCommandSelect(command: PaletteCommand) {
    if (command.kind === "navigate") {
      go(command.target);
      return;
    }
    const parsed = parseSlashInput(query, commands);
    const arg = parsed.command?.id === command.id ? parsed.arg : "";
    if (command.parametric && arg !== "") {
      void runOneShot(command, arg);
      return;
    }
    openForm(command, arg);
  }

  function onInputKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    const parsed = parseSlashInput(query, commands);
    if (parsed.command?.parametric && parsed.arg !== "") {
      e.preventDefault();
      e.stopPropagation();
      void runOneShot(parsed.command, parsed.arg);
    }
  }

  function onFormDone(result: Extract<QuickCreateResult, { ok: true }>) {
    close();
    router.push(result.href);
    router.refresh();
  }

  // Modalità corrente.
  const q = query.trim();
  const commandMode = q === "" || q.startsWith("/");
  const filtered = commandMode ? filterCommands(commands, query) : [];
  const creaCmds = filtered.filter((c) => c.group === "Crea");
  const vaiCmds = filtered.filter((c) => c.group === "Vai a");

  const searchTotal = searchResults
    ? SEARCH_GROUPS.reduce((n, g) => n + searchResults[g.key].length, 0)
    : 0;

  return (
    <>
      {isMobile ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Cerca o digita un comando"
          className="inline-flex h-9 w-44 items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground hover:bg-accent/50"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-left">Cerca…</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-8 w-full max-w-md items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/50"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate text-left">Cerca o digita…</span>
          <kbd className="pointer-events-none rounded border bg-muted px-1.5 font-mono text-xs">
            ⌘K
          </kbd>
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="overflow-hidden p-0">
          <DialogTitle className="sr-only">Comandi e ricerca</DialogTitle>
          <DialogDescription className="sr-only">
            Cerca tra le entità o digita un comando con &quot;/&quot;.
          </DialogDescription>

          {view.kind === "create-form" ? (
            <div
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setView({ kind: "root" });
                }
              }}
            >
              <QuickCreateForm
                entity={createEntity}
                arg={createArg}
                options={options}
                onDone={onFormDone}
                onCancel={() => setView({ kind: "root" })}
              />
            </div>
          ) : (
            <Command shouldFilter={false} className={CMDK_CLASS}>
              <div className="flex h-11 items-center gap-2 border-b px-3">
                <Search className="h-4 w-4 shrink-0 opacity-50" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onInputKeyDown}
                  placeholder="Cerca o digita un comando (es. /task)…"
                  className="flex h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <CommandList>
                {commandMode ? (
                  <>
                    {filtered.length === 0 ? (
                      <CommandEmpty>Nessun comando.</CommandEmpty>
                    ) : null}
                    {creaCmds.length > 0 ? (
                      <CommandGroup heading="Crea">
                        {creaCmds.map((c) => (
                          <CommandItem
                            key={c.id}
                            value={c.id}
                            onSelect={() => handleCommandSelect(c)}
                          >
                            {c.icon ? <c.icon /> : null}
                            <span>{c.label}</span>
                            {c.description ? (
                              <span className="ml-2 truncate text-xs text-muted-foreground">
                                {c.description}
                              </span>
                            ) : null}
                            <CommandShortcut>/{c.slash}</CommandShortcut>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    ) : null}
                    {vaiCmds.length > 0 ? (
                      <CommandGroup heading="Vai a">
                        {vaiCmds.map((c) => (
                          <CommandItem
                            key={c.id}
                            value={c.id}
                            onSelect={() => handleCommandSelect(c)}
                          >
                            {c.icon ? <c.icon /> : null}
                            <span>{c.label}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    ) : null}
                  </>
                ) : (
                  <>
                    {searching && !searchResults ? (
                      <div className="py-6 text-center text-sm text-muted-foreground">
                        Ricerca…
                      </div>
                    ) : null}
                    {searchResults && searchTotal === 0 && !searching ? (
                      <CommandEmpty>Nessun risultato.</CommandEmpty>
                    ) : null}
                    {searchResults
                      ? SEARCH_GROUPS.map((g) => {
                          const hits = searchResults[g.key];
                          if (hits.length === 0) return null;
                          return (
                            <CommandGroup key={g.key} heading={g.title}>
                              {hits.map((h) => (
                                <CommandItem
                                  key={`${g.key}-${h.id}`}
                                  value={`${g.key}-${h.id}`}
                                  onSelect={() => go(g.href(h.id))}
                                >
                                  <span className="truncate">{h.label}</span>
                                  {h.sublabel ? (
                                    <span className="ml-2 truncate text-xs text-muted-foreground">
                                      {h.sublabel}
                                    </span>
                                  ) : null}
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          );
                        })
                      : null}
                    <CommandGroup>
                      <CommandItem
                        value="__search_all__"
                        onSelect={() =>
                          go(`/dashboard/cerca?q=${encodeURIComponent(q)}`)
                        }
                      >
                        <Search />
                        <span>Cerca «{q}» in tutto</span>
                      </CommandItem>
                    </CommandGroup>
                  </>
                )}
              </CommandList>
            </Command>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
