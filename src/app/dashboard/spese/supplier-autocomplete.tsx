"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";

/**
 * Autocomplete a testo libero per il fornitore: suggerisce i fornitori già
 * usati (filtrati mentre si digita) ma consente di inserire un nome nuovo.
 * Il valore viene inviato col `name` indicato.
 */
export function SupplierAutocomplete({
  suppliers,
  name = "supplierName",
  id,
  placeholder,
  defaultValue = "",
}: {
  suppliers: string[];
  name?: string;
  id?: string;
  placeholder?: string;
  defaultValue?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);

  const q = value.trim().toLowerCase();
  const matches = (
    q
      ? suppliers.filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q)
      : suppliers
  ).slice(0, 8);

  return (
    // Popover in portal: dentro un dialog con scroll la lista non viene tagliata.
    <Popover open={open && matches.length > 0} onOpenChange={setOpen} modal={false}>
      <PopoverAnchor asChild>
        <Input
          id={id}
          name={name}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          placeholder={placeholder}
          autoComplete="off"
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-[var(--radix-popover-trigger-width)] p-0"
      >
        <ul className="max-h-48 overflow-auto p-1">
          {matches.map((s) => (
            <li key={s}>
              <button
                type="button"
                className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                onMouseDown={(e) => {
                  // mousedown (non click) per registrare prima del blur
                  e.preventDefault();
                  setValue(s);
                  setOpen(false);
                }}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
