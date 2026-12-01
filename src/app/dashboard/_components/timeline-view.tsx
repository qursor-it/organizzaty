"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Banknote,
  Building2,
  Calendar,
  CheckCircle2,
  CircleDot,
  FileText,
  Library,
  MessageCircle,
  Receipt,
  Repeat2,
  StickyNote,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { dayKeyInTz, formatRome, timeInRome } from "@/lib/datetime";
import type { Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import type { TimelineEventData } from "@/modules/timeline/timeline.types";
import { EVENT_TINT_CLASS } from "../calendario/event-tone";
import { EmptyState } from "./empty-state";

interface TypeMeta {
  label: string;
  icon: LucideIcon;
  tone: Tone;
}

// Tono per categoria (non per esito): distingue a colpo d'occhio l'ambito
// dell'evento (cliente, preventivo, fattura, ...) senza dover leggere il testo.
const TYPE_META: Record<string, TypeMeta> = {
  client_created: { label: "Cliente creato", icon: Building2, tone: "accent" },
  client_updated: { label: "Cliente aggiornato", icon: Building2, tone: "accent" },
  client_status_changed: { label: "Stato cliente", icon: Building2, tone: "accent" },
  lead_converted: { label: "Lead convertito", icon: UserPlus, tone: "accent" },
  quote_created: { label: "Preventivo creato", icon: FileText, tone: "info" },
  quote_status_changed: { label: "Stato preventivo", icon: FileText, tone: "info" },
  quote_version_created: { label: "Versione preventivo", icon: FileText, tone: "info" },
  invoice_created: { label: "Fattura creata", icon: Receipt, tone: "success" },
  invoice_status_changed: { label: "Stato fattura", icon: Receipt, tone: "success" },
  payment_received: { label: "Pagamento ricevuto", icon: Banknote, tone: "success" },
  payment_status_changed: { label: "Stato pagamento", icon: Banknote, tone: "warning" },
  money_movement_created: { label: "Movimento", icon: Wallet, tone: "neutral" },
  note_created: { label: "Nota", icon: StickyNote, tone: "muted" },
  knowledge_created: { label: "Knowledge base", icon: Library, tone: "muted" },
  task_completed: { label: "Task completato", icon: CheckCircle2, tone: "success" },
  calendar_event_created: { label: "Evento", icon: Calendar, tone: "info" },
  communication_logged: { label: "Comunicazione", icon: MessageCircle, tone: "muted" },
};

function metaFor(type: string): TypeMeta {
  return TYPE_META[type] ?? { label: type, icon: Repeat2, tone: "neutral" };
}

/**
 * Chip di filtro: categorie, non singoli tipi. Un cliente vivace produce una
 * decina di tipi diversi e la vecchia riga di checkbox (una per tipo) occupava
 * più spazio della timeline stessa; qui i tipi affini stanno insieme.
 */
const CATEGORIES: { id: string; label: string; types: string[] }[] = [
  {
    id: "commerciale",
    label: "Commerciale",
    types: [
      "quote_created",
      "quote_status_changed",
      "quote_version_created",
      "invoice_created",
      "invoice_status_changed",
      "payment_received",
      "payment_status_changed",
      "money_movement_created",
    ],
  },
  { id: "note", label: "Note", types: ["note_created"] },
  // Categoria a sé e non dentro "Note": in UI la Knowledge Base è una sezione
  // separata (sidebar, board, card della scheda cliente) e il chip compare
  // solo se il cliente ha davvero voci KB (v. `counts`/`chips`), quindi non
  // aggiunge rumore a chi non la usa.
  { id: "knowledge", label: "Knowledge base", types: ["knowledge_created"] },
  { id: "task", label: "Task", types: ["task_completed"] },
  { id: "eventi", label: "Eventi", types: ["calendar_event_created"] },
  { id: "comunicazioni", label: "Comunicazioni", types: ["communication_logged"] },
  {
    id: "cliente",
    label: "Cliente",
    types: [
      "client_created",
      "client_updated",
      "client_status_changed",
      "lead_converted",
    ],
  },
];

const CATEGORY_BY_TYPE = new Map<string, string>(
  CATEGORIES.flatMap((c) => c.types.map((t) => [t, c.id] as [string, string])),
);

/** Un tipo non ancora mappato non sparisce: finisce in "Altro". */
const OTHER_CATEGORY = { id: "altro", label: "Altro" };

function categoryOf(type: string): string {
  return CATEGORY_BY_TYPE.get(type) ?? OTHER_CATEGORY.id;
}

/** Link al dettaglio dell'entità di origine, se esiste una pagina dedicata. */
function entityHref(e: TimelineEventData): string | null {
  switch (e.entityType) {
    case "Quote":
      return `/dashboard/preventivi/${e.entityId}`;
    case "Invoice":
      return `/dashboard/fatture/${e.entityId}`;
    case "Client":
      return `/dashboard/clienti/${e.entityId}`;
    case "Lead":
      return `/dashboard/lead/${e.entityId}`;
    default:
      return null;
  }
}

/** Quanti eventi si renderizzano subito, e quanti ne aggiunge «Mostra altri». */
const PAGE_SIZE = 15;

export function TimelineView({
  events,
  emptyHint = "Crea una nota, un task o un evento per iniziare la storia del cliente.",
  selfEntityId,
}: {
  events: TimelineEventData[];
  emptyHint?: string;
  /**
   * Entità della pagina che ospita la timeline (preventivo, fattura): i suoi
   * eventi non linkano a sé stessi, gli altri (la fattura dal preventivo, il
   * preventivo dalla fattura) sì.
   */
  selfEntityId?: string;
}) {
  const [category, setCategory] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  if (events.length === 0) {
    return (
      <EmptyState
        icon={CircleDot}
        title="Nessuna attività registrata"
        hint={emptyHint}
      />
    );
  }

  // Conteggio per categoria: i chip mostrano solo quelle effettivamente
  // presenti nella timeline di questo cliente.
  const counts = new Map<string, number>();
  for (const e of events) {
    const c = categoryOf(e.type);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const chips = [...CATEGORIES, OTHER_CATEGORY].filter((c) => counts.has(c.id));

  const filtered = category
    ? events.filter((e) => categoryOf(e.type) === category)
    : events;
  const visible = filtered.slice(0, limit);
  const remaining = filtered.length - visible.length;

  function selectCategory(next: string | null) {
    setCategory(next);
    setLimit(PAGE_SIZE);
  }

  // Raggruppamento per giorno (gli eventi arrivano già in ordine decrescente).
  const todayKey = dayKeyInTz(new Date());
  const groups: { key: string; label: string; items: TimelineEventData[] }[] = [];
  for (const e of visible) {
    const key = dayKeyInTz(new Date(e.occurredAt));
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(e);
    else
      groups.push({
        key,
        label: formatRome(new Date(e.occurredAt), {
          weekday: "long",
          day: "2-digit",
          month: "long",
        }),
        items: [e],
      });
  }

  return (
    <div className="space-y-4">
      {chips.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => selectCategory(null)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs transition-colors",
              category === null
                ? "bg-muted font-medium"
                : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
            )}
          >
            Tutti <span className="tabular-nums">· {events.length}</span>
          </button>
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => selectCategory(category === c.id ? null : c.id)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs transition-colors",
                category === c.id
                  ? "bg-muted font-medium"
                  : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              {c.label} <span className="tabular-nums">· {counts.get(c.id)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g.key} className="space-y-2">
            <div className="flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {g.label}
              {g.key === todayKey ? (
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal normal-case tracking-normal text-foreground">
                  Oggi
                </span>
              ) : null}
            </div>
            <ol className="space-y-3">
              {g.items.map((e) => {
                const meta = metaFor(e.type);
                const Icon = meta.icon;
                const href = e.entityId === selfEntityId ? null : entityHref(e);
                const details = [
                  timeInRome(new Date(e.occurredAt)),
                  e.createdByName,
                  e.description,
                ].filter(Boolean);
                return (
                  <li key={e.id} className="flex gap-3">
                    <span
                      className={cn(
                        "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
                        EVENT_TINT_CLASS[meta.tone],
                      )}
                      title={meta.label}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug">
                        {href ? (
                          <Link href={href} className="underline-offset-2 hover:underline">
                            {e.title}
                          </Link>
                        ) : (
                          e.title
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                        {details.join(" · ")}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>

      {remaining > 0 ? (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE_SIZE)}
          className="w-full rounded-lg border border-dashed py-2 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          Mostra altri <span className="tabular-nums">({remaining})</span>
        </button>
      ) : null}
    </div>
  );
}
