import type { LucideIcon } from "lucide-react";
import type { NavAccess, NavPermission } from "@/navigation/sidebar-items";

/** Chiave dell'entità creabile dai comandi (modalità form/parametrica). */
export type CreateEntity =
  | "task"
  | "note"
  | "client"
  | "lead"
  | "project"
  | "event"
  | "expense"
  | "payment";

/** Permesso minimo richiesto da un comando (filtro UX lato client, vedi isNavAllowed). */
export type CommandPermission = NavPermission;

export interface PaletteCommand {
  id: string;
  label: string;
  description?: string;
  /** Termini extra per il match del typeahead. */
  keywords: string[];
  /** Parola dopo "/" che attiva il comando (es. "task"). */
  slash: string;
  group: "Crea" | "Vai a";
  kind: "navigate" | "create";
  /** Per navigate: rotta; per create: chiave entità (CreateEntity). */
  target: string;
  permission: CommandPermission;
  icon?: LucideIcon;
  /** Se presente, il comando accetta un argomento testuale "one-shot". */
  parametric?: { field: string };
}

/** Permessi passati dal layout (server) al client, gli stessi della sidebar. */
export type PalettePermissions = NavAccess;

export interface NamedOption {
  id: string;
  name: string;
}

/** Opzioni caricate lazy per i form inline. */
export interface PaletteOptions {
  clients: NamedOption[];
  projects: NamedOption[];
  users: NamedOption[];
  accounts: NamedOption[];
  expenseCategories: NamedOption[];
}

export type QuickCreateResult =
  | { ok: true; id: string; href: string; label: string }
  | { ok: false; error: string };
