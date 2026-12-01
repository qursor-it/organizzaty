import type { Tone } from "@/lib/status-badge";

/**
 * Colore evento derivato dal cliente: hash deterministico di clientId su una
 * rotazione di toni. Nessuna migrazione DB: il colore è puramente frontend.
 * "warning" è escluso dalla rotazione perché riservato alle proposte di call
 * (tratteggiate ambra); "neutral" è il tono degli eventi senza cliente.
 */
const CLIENT_TONES: Tone[] = ["info", "accent", "success", "orange", "danger"];

export function eventTone(clientId: string | null | undefined): Tone {
  if (!clientId) return "neutral";
  let hash = 0;
  for (let i = 0; i < clientId.length; i++) {
    hash = (hash * 31 + clientId.charCodeAt(i)) | 0;
  }
  return CLIENT_TONES[Math.abs(hash) % CLIENT_TONES.length];
}

/** Chip evento nelle celle del mese: tinta soft + testo a tono + barra sinistra. */
export const EVENT_CHIP_CLASS: Record<Tone, string> = {
  neutral:
    "border-l-2 border-l-slate-500 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  muted: "border-l-2 border-l-slate-500 bg-muted text-muted-foreground",
  info: "border-l-2 border-l-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  success:
    "border-l-2 border-l-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning:
    "border-l-2 border-l-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger:
    "border-l-2 border-l-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  accent:
    "border-l-2 border-l-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  orange:
    "border-l-2 border-l-orange-500 bg-orange-500/10 text-orange-700 dark:text-orange-300",
};

/** Sfondo pieno a tono: barre verticali delle card agenda, accento del quick-view, pallini. */
export const EVENT_SOLID_CLASS: Record<Tone, string> = {
  neutral: "bg-slate-500",
  muted: "bg-slate-400",
  info: "bg-blue-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  accent: "bg-violet-500",
  orange: "bg-orange-500",
};

/**
 * Tinta piatta a tono (sfondo /10 + testo): tile e icone circolari che
 * ereditano il colore del cliente ma non sono cliccabili — come
 * EVENT_BLOCK_CLASS, senza lo stato hover.
 */
export const EVENT_TINT_CLASS: Record<Tone, string> = {
  neutral: "bg-slate-500/10 text-slate-700 dark:text-slate-300",
  muted: "bg-muted text-muted-foreground",
  info: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  success: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  accent: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  orange: "bg-orange-500/10 text-orange-700 dark:text-orange-300",
};

/** Blocchi della vista settimana: come i chip ma senza barra (l'altezza è il contenuto). */
export const EVENT_BLOCK_CLASS: Record<Tone, string> = {
  neutral:
    "bg-slate-500/10 text-slate-700 hover:bg-slate-500/20 dark:text-slate-300",
  muted: "bg-muted text-muted-foreground hover:bg-muted/80",
  info: "bg-blue-500/10 text-blue-700 hover:bg-blue-500/20 dark:text-blue-300",
  success:
    "bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300",
  warning:
    "bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300",
  danger:
    "bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300",
  accent:
    "bg-violet-500/10 text-violet-700 hover:bg-violet-500/20 dark:text-violet-300",
  orange:
    "bg-orange-500/10 text-orange-700 hover:bg-orange-500/20 dark:text-orange-300",
};
