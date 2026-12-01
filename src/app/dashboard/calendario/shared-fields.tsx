"use client";

import type { LucideIcon } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { EVENT_SOLID_CLASS, eventTone } from "./event-tone";

/** Riga "quick entry" dei dialog evento/proposta: icona muted a sinistra
 * allineata alla prima riga del contenuto, campo a destra. */
export function QuickRow({
  icon: Icon,
  children,
  className,
}: {
  icon: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-3.5", className)}>
      <Icon className="mt-2 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Titolo: campo obbligatorio comune a evento e proposta di call.
 * `variant="bare"`: titolo grande senza label né bordo (solo border-b), lo
 * stile "quick entry" del dialog evento/proposta. */
export function TitleField({
  idPrefix,
  title,
  onTitleChange,
  className,
  inputClassName,
  variant = "boxed",
  placeholder,
}: {
  idPrefix: string;
  title: string;
  onTitleChange: (value: string) => void;
  className?: string;
  /** Override tocchi più larghi su mobile (es. "h-11 text-base"). */
  inputClassName?: string;
  variant?: "boxed" | "bare";
  placeholder?: string;
}) {
  if (variant === "bare") {
    return (
      <Input
        id={`${idPrefix}-title`}
        name="title"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        required
        aria-label="Titolo"
        placeholder={placeholder ?? "Aggiungi titolo…"}
        className={cn(
          "h-auto rounded-none border-0 border-b px-0 pb-2.5 text-2xl leading-tight font-semibold tracking-tight shadow-none placeholder:font-medium placeholder:text-muted-foreground focus-visible:border-b-primary focus-visible:ring-0",
          inputClassName,
          className,
        )}
      />
    );
  }
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={`${idPrefix}-title`}>Titolo</Label>
      <Input
        id={`${idPrefix}-title`}
        name="title"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        required
        className={inputClassName}
      />
    </div>
  );
}

/** Descrizione: area di testo multi-riga (note, link alla call, ordine del giorno…). */
export function DescriptionField({
  idPrefix,
  description,
  onDescriptionChange,
  placeholder = "Note, link alla call, ordine del giorno…",
  className,
  textareaClassName,
  variant = "boxed",
}: {
  idPrefix: string;
  description: string;
  onDescriptionChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** Override tocchi più larghi su mobile (es. "min-h-20 text-base"). */
  textareaClassName?: string;
  variant?: "boxed" | "bare";
}) {
  if (variant === "bare") {
    return (
      <Textarea
        id={`${idPrefix}-desc`}
        name="description"
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        placeholder={placeholder}
        aria-label="Descrizione"
        className={cn(
          "-mx-2 min-h-10 w-[calc(100%+1rem)] resize-none border-0 px-2 py-1.5 shadow-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-0",
          textareaClassName,
          className,
        )}
      />
    );
  }
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={`${idPrefix}-desc`}>Descrizione</Label>
      <Textarea
        id={`${idPrefix}-desc`}
        name="description"
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        placeholder={placeholder}
        className={cn("min-h-16", textareaClassName)}
      />
    </div>
  );
}

/** Cliente: combobox con un pallino del colore evento (eventTone) accanto al nome selezionato. */
export function ClientField({
  idPrefix,
  clientId,
  onClientIdChange,
  clients,
  className,
  variant = "boxed",
}: {
  idPrefix: string;
  clientId: string;
  onClientIdChange: (value: string) => void;
  clients: { id: string; name: string }[];
  className?: string;
  /** `bare`: trigger silenzioso senza label/bordo (riga "quick entry"). */
  variant?: "boxed" | "bare";
}) {
  const bare = variant === "bare";
  const combobox = (
    <div className="relative">
      {clientId ? (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-1/2 left-3 z-10 size-2 -translate-y-1/2 rounded-full",
            bare && "left-2",
            EVENT_SOLID_CLASS[eventTone(clientId)],
          )}
        />
      ) : null}
      <Combobox
        id={`${idPrefix}-client`}
        name="clientId"
        value={clientId}
        onValueChange={onClientIdChange}
        options={[
          { value: "", label: bare ? "Nessun cliente" : "—" },
          ...clients.map((c) => ({ value: c.id, label: c.name })),
        ]}
        placeholder={bare ? "Aggiungi cliente" : "—"}
        searchPlaceholder="Cerca cliente…"
        className={cn(
          "w-full",
          bare &&
            "-mx-2 w-[calc(100%+1rem)] border-0 px-2 shadow-none transition-colors hover:bg-muted",
          clientId && (bare ? "pl-6" : "pl-7"),
        )}
        aria-label={bare ? "Cliente" : undefined}
      />
    </div>
  );
  if (bare) return <div className={className}>{combobox}</div>;
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={`${idPrefix}-client`}>Cliente (opz.)</Label>
      {combobox}
    </div>
  );
}

