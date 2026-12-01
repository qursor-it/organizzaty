import type { Tone } from "@/lib/status-badge";
import { DIRECT_FILE_FILTER } from "@/modules/attachments/attachment.schema";

/**
 * Tassonomia condivisa della sezione Gestione File: etichetta italiana, tono del
 * badge, rotta dell'entità collegata e colore del segmento nella barra dello
 * spazio occupato. Unica fonte per albero, tabella e card storage, così una
 * categoria ha lo stesso nome e lo stesso colore ovunque.
 */
export interface FileCategoryMeta {
  /** Etichetta al singolare, per il badge "Tipo" della riga. */
  label: string;
  /** Etichetta al plurale, per albero, filtri e legenda della barra. */
  plural: string;
  tone: Tone;
  /** Rotta di dettaglio dell'entità collegata (assente per i file diretti). */
  basePath?: string;
  /** Classe di riempimento del segmento nella barra dello spazio occupato. */
  barClass: string;
}

export const FILE_CATEGORIES: Record<string, FileCategoryMeta> = {
  [DIRECT_FILE_FILTER]: {
    label: "Diretto",
    plural: "Caricamenti diretti",
    tone: "neutral",
    barClass: "bg-sky-500",
  },
  client: {
    label: "Cliente",
    plural: "Clienti",
    tone: "info",
    basePath: "/dashboard/clienti",
    barClass: "bg-emerald-500",
  },
  project: {
    label: "Progetto",
    plural: "Progetti",
    tone: "accent",
    basePath: "/dashboard/progetti",
    barClass: "bg-violet-500",
  },
  task: {
    label: "Task",
    plural: "Task",
    tone: "success",
    basePath: "/dashboard/task",
    barClass: "bg-amber-400",
  },
  lead: {
    label: "Lead",
    plural: "Lead",
    tone: "orange",
    basePath: "/dashboard/lead",
    barClass: "bg-orange-400",
  },
  candidate: {
    label: "Candidato",
    plural: "Colloqui",
    tone: "accent",
    basePath: "/dashboard/colloqui",
    barClass: "bg-lime-500",
  },
  note: {
    label: "Nota",
    plural: "Note",
    tone: "muted",
    basePath: "/dashboard/note",
    barClass: "bg-teal-500",
  },
  quote: {
    label: "Preventivo",
    plural: "Preventivi",
    tone: "warning",
    basePath: "/dashboard/preventivi",
    barClass: "bg-rose-500",
  },
  invoice: {
    label: "Fattura",
    plural: "Fatture",
    tone: "danger",
    basePath: "/dashboard/fatture",
    barClass: "bg-fuchsia-500",
  },
  // File di una condivisione esterna (messi nel link o ricevuti da fuori).
  // Senza `basePath`: la console delle condivisioni (/dashboard/condivisioni)
  // è una lista con dialog, non ha una pagina per la singola share, quindi non
  // c'è un `<base>/<id>` da comporre — meglio nessun link che un link rotto.
  file_share: {
    label: "Condivisione",
    plural: "Condivisioni",
    tone: "info",
    barClass: "bg-cyan-500",
  },
};

/** Categoria dei PDF generati dei preventivi: non è una riga Attachment. */
export const QUOTE_PDF_CATEGORY: FileCategoryMeta = {
  label: "PDF preventivo",
  plural: "PDF preventivi",
  tone: "warning",
  barClass: "bg-indigo-500",
};

/** Categorie minori accorpate nella barra per non affollarla. */
export const OTHER_CATEGORY: FileCategoryMeta = {
  label: "Altro",
  plural: "Altro",
  tone: "neutral",
  barClass: "bg-slate-400",
};

/** Meta della categoria, con un fallback neutro per i tipi fuori registro. */
export function fileCategory(entityType: string | null): FileCategoryMeta {
  return (
    FILE_CATEGORIES[entityType ?? DIRECT_FILE_FILTER] ?? {
      label: entityType ?? "File",
      plural: entityType ?? "File",
      tone: "neutral" as Tone,
      barClass: OTHER_CATEGORY.barClass,
    }
  );
}

/** Link alla pagina dell'entità collegata, se il tipo ne ha una. */
export function entityHref(
  entityType: string | null,
  entityId: string | null,
): string | null {
  if (!entityType || !entityId) return null;
  const base = FILE_CATEGORIES[entityType]?.basePath;
  return base ? `${base}/${entityId}` : null;
}
