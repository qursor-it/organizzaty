import {
  Banknote,
  Building2,
  CalendarPlus,
  FileText,
  ListTodo,
  Receipt,
  StickyNote,
  Target,
  Wallet,
} from "lucide-react";
import { isNavAllowed, sidebarItems } from "@/navigation/sidebar-items";
import type { PaletteCommand, PalettePermissions } from "./types";

/** Comandi di creazione rapida (form inline / parametrici). */
const CREATE_COMMANDS: PaletteCommand[] = [
  {
    id: "create.task",
    label: "Nuovo task",
    description: "Crea un task con priorità media",
    keywords: ["task", "attività", "todo", "nuovo"],
    slash: "task",
    group: "Crea",
    kind: "create",
    target: "task",
    permission: "any",
    icon: ListTodo,
    parametric: { field: "title" },
  },
  {
    id: "create.note",
    label: "Nuova nota",
    description: "Crea una nota rapida",
    keywords: ["nota", "note", "appunto"],
    slash: "nota",
    group: "Crea",
    kind: "create",
    target: "note",
    permission: "any",
    icon: StickyNote,
    parametric: { field: "content" },
  },
  {
    id: "create.client",
    label: "Nuovo cliente",
    description: "Crea un cliente",
    keywords: ["cliente", "client", "azienda"],
    slash: "cliente",
    group: "Crea",
    kind: "create",
    target: "client",
    permission: { module: "clients", level: "write" },
    icon: Building2,
    parametric: { field: "name" },
  },
  {
    id: "create.lead",
    label: "Nuovo lead",
    description: "Crea un lead",
    keywords: ["lead", "contatto", "opportunità"],
    slash: "lead",
    group: "Crea",
    kind: "create",
    target: "lead",
    permission: { module: "leads", level: "write" },
    icon: Target,
    parametric: { field: "name" },
  },
  {
    id: "create.project",
    label: "Nuovo progetto",
    description: "Crea un progetto per un cliente",
    keywords: ["progetto", "project", "commessa"],
    slash: "progetto",
    group: "Crea",
    kind: "create",
    target: "project",
    permission: { module: "projects", level: "write" },
    icon: FileText,
  },
  {
    id: "create.event",
    label: "Nuovo evento",
    description: "Aggiungi un evento al calendario",
    keywords: ["evento", "calendario", "appuntamento", "meeting"],
    slash: "evento",
    group: "Crea",
    kind: "create",
    target: "event",
    permission: "any",
    icon: CalendarPlus,
  },
  {
    id: "create.expense",
    label: "Nuova spesa",
    description: "Registra una spesa (bozza)",
    keywords: ["spesa", "expense", "costo", "uscita"],
    slash: "spesa",
    group: "Crea",
    kind: "create",
    target: "expense",
    permission: { module: "expenses", level: "write" },
    icon: Receipt,
  },
  {
    id: "create.payment",
    label: "Nuovo incasso",
    description: "Registra un incasso atteso",
    keywords: ["incasso", "pagamento", "payment", "entrata"],
    slash: "incasso",
    group: "Crea",
    kind: "create",
    target: "payment",
    permission: { module: "payments", level: "write" },
    icon: Banknote,
  },
  {
    id: "create.quote",
    label: "Nuovo preventivo",
    description: "Apri la pagina preventivi",
    keywords: ["preventivo", "quote"],
    slash: "preventivo",
    group: "Crea",
    kind: "navigate",
    target: "/dashboard/preventivi",
    permission: { module: "quotes", level: "read" },
    icon: FileText,
  },
  {
    id: "create.invoice",
    label: "Nuova fattura",
    description: "Apri la pagina fatture",
    keywords: ["fattura", "invoice"],
    slash: "fattura",
    group: "Crea",
    kind: "navigate",
    target: "/dashboard/fatture",
    permission: { module: "invoices", level: "read" },
    icon: Wallet,
  },
];

function slugFromUrl(url: string): string {
  return url.split("/").pop() ?? url;
}

/** Comandi "Vai a" generati dalla sidebar. */
const NAV_COMMANDS: PaletteCommand[] = sidebarItems
  .flatMap((group) => group.items)
  .flatMap((item) => [item, ...(item.subItems ?? [])])
  // Le voci madri senza pagina (es. "Contatti") non sono una destinazione.
  .flatMap((item) => (item.url ? [{ ...item, url: item.url }] : []))
  .map((item) => ({
    id: `nav.${item.url}`,
    label: item.title,
    description: undefined,
    keywords: [item.title.toLowerCase(), slugFromUrl(item.url)],
    slash: slugFromUrl(item.url),
    group: "Vai a" as const,
    kind: "navigate" as const,
    target: item.url,
    // Stessa regola della voce di sidebar (vedi isNavAllowed).
    permission: item.permission ?? "any",
    icon: item.icon,
  }));

const ALL_COMMANDS: PaletteCommand[] = [...CREATE_COMMANDS, ...NAV_COMMANDS];

/** Comandi visibili per l'utente corrente. */
export function buildCommands(perms: PalettePermissions): PaletteCommand[] {
  return ALL_COMMANDS.filter((c) => isNavAllowed(c, perms));
}

/** Trova un comando di creazione per slash (case-insensitive). */
export function findCommandBySlash(
  slash: string,
  commands: PaletteCommand[],
): PaletteCommand | null {
  const s = slash.toLowerCase();
  return commands.find((c) => c.slash.toLowerCase() === s) ?? null;
}
