"use client";

import { useState } from "react";
import { ChevronDown, FilePlus2, Library, Trash2 } from "lucide-react";
import { RichTextInput } from "@/components/editor/rich-text-input";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  clauseFromTemplate,
  emptyClause,
  moveBy,
  type ClauseState,
  type ClauseTemplateOption,
} from "./editor-state";
import { ReorderButtons } from "./reorder-buttons";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

/**
 * Clausole del documento.
 *
 * Inserire una clausola dalla libreria ne COPIA titolo e testo nel preventivo
 * (`sourceTemplateId` resta solo come provenienza): da lì in poi le due vite
 * sono separate — ritoccare la clausola qui non cambia la libreria, e
 * aggiornare la libreria non riscrive i preventivi già mandati al cliente.
 *
 * Una clausola senza titolo o senza testo resta in pagina ma non viene
 * salvata: lo schema li pretende entrambi.
 */
export function ClausesEditor({
  clauses,
  templates,
  disabled,
  onChange,
}: {
  clauses: ClauseState[];
  templates: ClauseTemplateOption[];
  disabled: boolean;
  /** Updater sull'elenco corrente, come in `PhaseListEditor` (stessa ragione). */
  onChange: (
    update: (prev: ClauseState[]) => ClauseState[],
    immediate?: boolean,
  ) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Le clausole appena inserite si aprono da sole: chi le aggiunge le sta per
  // leggere o adattare.
  const [openKeys, setOpenKeys] = useState<string[]>([]);

  const used = new Set(
    clauses.map((clause) => clause.sourceTemplateId).filter(Boolean),
  );
  const available = templates.filter((template) => !used.has(template.id));
  const query = search.trim().toLowerCase();
  const filtered = query
    ? available.filter((template) => template.title.toLowerCase().includes(query))
    : available;

  function addClause(clause: ClauseState) {
    setOpenKeys((keys) => [...keys, clause.key]);
    onChange((prev) => [...prev, clause], true);
  }

  function patchClause(key: string, values: Partial<ClauseState>) {
    onChange((prev) =>
      prev.map((clause) => (clause.key === key ? { ...clause, ...values } : clause)),
    );
  }

  return (
    <div className="space-y-3">
      {clauses.length === 0 ? (
        <EmptyState title="Nessuna clausola" hint="Aggiungine dalla libreria o scrivine una su misura per questo preventivo." />
      ) : null}

      <ul className="space-y-2">
        {clauses.map((clause, index) => {
          const incomplete = !clause.title.trim() || !clause.bodyHtml.trim();
          const open = openKeys.includes(clause.key);
          return (
            <li key={clause.key} className="rounded-lg border bg-card p-3">
              <Collapsible
                open={open}
                onOpenChange={(next) =>
                  setOpenKeys((keys) =>
                    next
                      ? [...keys, clause.key]
                      : keys.filter((key) => key !== clause.key),
                  )
                }
              >
                <div className="flex items-center gap-2">
                  <Input
                    value={clause.title}
                    disabled={disabled}
                    aria-label={`Titolo della clausola ${index + 1}`}
                    placeholder="Titolo della clausola"
                    onChange={(e) => patchClause(clause.key, { title: e.target.value })}
                  />
                  <ReorderButtons
                    label={`clausola ${index + 1}`}
                    index={index}
                    count={clauses.length}
                    disabled={disabled}
                    onMove={(delta) =>
                      onChange((prev) => moveBy(prev, index, delta), true)
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={`Elimina clausola ${index + 1}`}
                    onClick={() =>
                      onChange(
                        (prev) => prev.filter((row) => row.key !== clause.key),
                        true,
                      )
                    }
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${open ? "Nascondi" : "Mostra"} il testo della clausola ${index + 1}`}
                    >
                      <ChevronDown
                        className={cn("size-4 transition-transform", open && "rotate-180")}
                      />
                    </Button>
                  </CollapsibleTrigger>
                </div>

                <CollapsibleContent className="pt-3">
                  <RichTextInput
                    value={clause.bodyHtml}
                    editable={!disabled}
                    minHeightPx={110}
                    ariaLabel={`Testo della clausola ${index + 1}`}
                    placeholder="Testo della clausola…"
                    onChange={(html) => patchClause(clause.key, { bodyHtml: html })}
                  />
                </CollapsibleContent>
              </Collapsible>

              {incomplete ? (
                <p className="pt-2 text-xs text-muted-foreground">
                  Titolo e testo sono entrambi necessari perché la clausola entri
                  nel documento.
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <Popover
          open={pickerOpen}
          onOpenChange={(next) => {
            setPickerOpen(next);
            if (!next) setSearch("");
          }}
        >
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={disabled}>
              <Library className="size-4" />
              Aggiungi clausola
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 p-0">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder="Cerca nella libreria…"
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                <CommandEmpty>
                  {templates.length === 0
                    ? "La libreria è vuota."
                    : "Nessuna clausola disponibile."}
                </CommandEmpty>
                <CommandGroup>
                  {filtered.map((template) => (
                    <CommandItem
                      key={template.id}
                      value={template.id}
                      onSelect={() => {
                        addClause(clauseFromTemplate(template));
                        setPickerOpen(false);
                        setSearch("");
                      }}
                    >
                      {template.title}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => addClause(emptyClause())}
        >
          <FilePlus2 className="size-4" />
          Nuova clausola vuota
        </Button>
      </div>
    </div>
  );
}
