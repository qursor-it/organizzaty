"use client";

import { Plus, Trash2 } from "lucide-react";
import { RichTextInput } from "@/components/editor/rich-text-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { MAX_QUOTE_SECTIONS } from "@/lib/quote-doc/view-model";
import {
  isCustomSection,
  moveBy,
  newCustomSection,
  sectionLabel,
  type SectionState,
} from "./editor-state";
import { ReorderButtons } from "./reorder-buttons";

/**
 * Sezioni di coda del documento: le sei standard (perimetro escluso, garanzia,
 * proprietà del software…) più quelle personalizzate, con titolo scritto
 * dall'utente.
 *
 * Le standard ci sono sempre tutte, l'interruttore decide quali finiscono nel
 * documento; le personalizzate si aggiungono e si eliminano. Il renderer salta
 * comunque le sezioni attive ma vuote (e le personalizzate senza titolo), quindi
 * accendere una sezione senza scriverci nulla non produce un titolo orfano nel PDF.
 */
export function SectionsEditor({
  sections,
  disabled,
  onChange,
}: {
  sections: SectionState[];
  disabled: boolean;
  /** Updater sull'elenco corrente, come in `PhaseListEditor` (stessa ragione). */
  onChange: (
    update: (prev: SectionState[]) => SectionState[],
    immediate?: boolean,
  ) => void;
}) {
  function patchSection(
    key: string,
    values: Partial<SectionState>,
    immediate = false,
  ) {
    onChange(
      (prev) =>
        prev.map((section) =>
          section.key === key ? { ...section, ...values } : section,
        ),
      immediate,
    );
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {sections.map((section, index) => {
          const label = sectionLabel(section);
          const custom = isCustomSection(section);
          return (
            <li key={section.key} className="rounded-lg border bg-card p-3">
              <div className="flex items-center gap-2">
                <Switch
                  id={`sezione-${section.key}`}
                  checked={section.enabled}
                  disabled={disabled}
                  aria-label={`Includi la sezione ${label}`}
                  onCheckedChange={(enabled) =>
                    patchSection(section.key, { enabled }, true)
                  }
                />
                {custom ? (
                  <Input
                    value={section.title}
                    disabled={disabled}
                    aria-label={`Titolo della sezione ${index + 1}`}
                    placeholder="Titolo della sezione"
                    className="mr-auto"
                    onChange={(e) =>
                      patchSection(section.key, { title: e.target.value })
                    }
                  />
                ) : (
                  <Label htmlFor={`sezione-${section.key}`} className="mr-auto">
                    {label}
                  </Label>
                )}
                <ReorderButtons
                  label={`sezione ${label}`}
                  index={index}
                  count={sections.length}
                  disabled={disabled}
                  onMove={(delta) =>
                    onChange((prev) => moveBy(prev, index, delta), true)
                  }
                />
                {custom ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={`Elimina la sezione ${label}`}
                    onClick={() =>
                      onChange(
                        (prev) => prev.filter((row) => row.key !== section.key),
                        true,
                      )
                    }
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ) : null}
              </div>

              {section.enabled ? (
                <div className="pt-3">
                  <RichTextInput
                    value={section.contentHtml}
                    editable={!disabled}
                    minHeightPx={110}
                    ariaLabel={`Contenuto della sezione ${label}`}
                    placeholder="Testo della sezione…"
                    onChange={(html) =>
                      patchSection(section.key, { contentHtml: html })
                    }
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || sections.length >= MAX_QUOTE_SECTIONS}
        onClick={() => onChange((prev) => [...prev, newCustomSection()], true)}
      >
        <Plus className="size-4" />
        Aggiungi sezione
      </Button>
    </div>
  );
}
