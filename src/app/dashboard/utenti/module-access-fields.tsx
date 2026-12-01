"use client";

import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MODULE_KEYS, type ModuleKey } from "@/lib/access-control/modules";

export type ModuleAccessLevel = "none" | "read" | "write" | "manage";

const MODULE_LABELS: Record<ModuleKey, string> = {
  clients: "Clienti",
  leads: "Lead",
  candidates: "Colloqui",
  projects: "Progetti",
  quotes: "Preventivi",
  tags: "Tag",
  money: "Soldi",
  invoices: "Fatture",
  payments: "Pagamenti",
  expenses: "Spese",
  fixed_costs: "Costi fissi",
  recurring_incomes: "Incassi ricorrenti",
  forecast: "Prospettive",
  attachments: "Allegati",
  audit: "Audit log",
  settings: "Impostazioni",
  users: "Utenti",
  tasks: "Task",
  workspaces: "Kanban / Workspace",
  notes: "Note",
  note_folders: "Cartelle note",
  file_folders: "Cartelle file",
  file_shares: "Condivisioni file",
  calendar: "Calendario",
  call_proposals: "Proposte di chiamata",
  comments: "Commenti",
  communications: "Comunicazioni",
  personal_finance: "Finanza personale",
  mcp: "Connettore MCP",
  email_accounts: "Account email",
};

const LEVEL_LABELS: Record<ModuleAccessLevel, string> = {
  none: "Nessuno",
  read: "Lettura",
  write: "Scrittura",
  manage: "Gestione",
};

const LEVELS: ModuleAccessLevel[] = ["none", "read", "write", "manage"];

export type ModuleLevels = Record<ModuleKey, ModuleAccessLevel>;

/** Stato iniziale della griglia: i livelli dati, "none" per tutto il resto. */
export function initialLevels(
  initialAccess: { module: ModuleKey; level: ModuleAccessLevel }[] = [],
): ModuleLevels {
  const map = Object.fromEntries(
    initialAccess.map((a) => [a.module, a.level]),
  ) as Partial<ModuleLevels>;
  return Object.fromEntries(
    MODULE_KEYS.map((m) => [m, map[m] ?? "none"]),
  ) as ModuleLevels;
}

/** Stato della griglia + comodo accesso ai livelli. */
export function useModuleLevels(initialAccess?: { module: ModuleKey; level: ModuleAccessLevel }[]) {
  return useState<ModuleLevels>(() => initialLevels(initialAccess));
}

/**
 * Solo i selettori modulo x livello, senza form ne' azione: li usano sia la griglia dei permessi di
 * un utente esistente sia l'invito per email. Il livello "manage" sul modulo "users" non e'
 * selezionabile: il service lo rifiuta comunque.
 */
export function ModuleAccessFields({
  levels,
  onChange,
}: {
  levels: ModuleLevels;
  onChange: (module: ModuleKey, level: ModuleAccessLevel) => void;
}) {
  return (
    <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
      {MODULE_KEYS.map((module) => (
        <div key={module} className="flex items-center justify-between gap-2 text-sm">
          <span className="truncate text-muted-foreground">{MODULE_LABELS[module]}</span>
          <Select
            value={levels[module]}
            onValueChange={(v) => onChange(module, v as ModuleAccessLevel)}
          >
            <SelectTrigger
              aria-label={`Permesso: ${MODULE_LABELS[module]}`}
              className="h-8 w-32 shrink-0 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LEVELS.filter((lvl) => !(module === "users" && lvl === "manage")).map(
                (lvl) => (
                  <SelectItem key={lvl} value={lvl}>
                    {LEVEL_LABELS[lvl]}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}
