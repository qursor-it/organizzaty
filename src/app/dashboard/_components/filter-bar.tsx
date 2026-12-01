"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

type ApplyFn = (patch: Record<string, string | undefined>) => void;

const FilterBarContext = createContext<ApplyFn | null>(null);

/**
 * Barra filtri live per le pagine elenco: le modifiche aggiornano i
 * searchParams via router.replace (dentro una transition) invece di un submit
 * form completo. Preserva gli altri searchParams correnti (sort, dir, view...)
 * e resetta sempre `page`. `FilterSearchInput`/`FilterSelect` vanno annidati
 * dentro come children.
 */
export function FilterBar({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const apply: ApplyFn = (patch) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("page");
    startTransition(() => {
      router.replace(`${pathname}?${params.toString()}`);
    });
  };

  return (
    <FilterBarContext.Provider value={apply}>
      <div
        className={cn(
          "flex flex-col gap-2 transition-opacity duration-150 sm:flex-row sm:flex-wrap sm:items-center",
          isPending && "opacity-60",
          className,
        )}
      >
        {children}
      </div>
    </FilterBarContext.Provider>
  );
}

export function useApplyFilter() {
  const apply = useContext(FilterBarContext);
  if (!apply) throw new Error("FilterSearchInput/FilterSelect devono stare dentro <FilterBar>");
  return apply;
}

/**
 * Pausa dopo l'ultimo tasto prima di lanciare la ricerca. Il server risponde
 * in ~20ms: l'attesa che l'utente sente è quasi tutta questa, quindi non
 * alzarla senza una buona ragione.
 */
const SEARCH_DEBOUNCE_MS = 250;

/** Input di ricerca live: debounce breve (`SEARCH_DEBOUNCE_MS`), Invio applica subito. */
export function FilterSearchInput({
  paramKey = "search",
  value,
  className,
  ...props
}: {
  paramKey?: string;
  value: string;
  className?: string;
} & Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "defaultValue">) {
  const apply = useApplyFilter();
  const [text, setText] = useState(value);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Risincronizza se il valore cambia dall'esterno (es. link "pulisci filtri").
  useEffect(() => setText(value), [value]);

  return (
    <Input
      value={text}
      className={className}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(
          () => apply({ [paramKey]: next || undefined }),
          SEARCH_DEBOUNCE_MS,
        );
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        apply({ [paramKey]: text || undefined });
      }}
      {...props}
    />
  );
}

/** Select che applica il filtro immediatamente al cambio. */
export function FilterSelect({
  paramKey,
  value,
  placeholder,
  options,
  className,
  ariaLabel,
  id,
  contentClassName,
}: {
  paramKey: string;
  value: string;
  placeholder: string;
  options: { value: string; label: string }[];
  className?: string;
  ariaLabel?: string;
  id?: string;
  contentClassName?: string;
}) {
  const apply = useApplyFilter();

  return (
    <Select value={value} onValueChange={(v) => apply({ [paramKey]: v || undefined })}>
      <SelectTrigger id={id} className={className} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className={contentClassName} position="popper">
        <SelectItem value="">{placeholder}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
