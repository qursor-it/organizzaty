import { Bookmark, Bug, ChevronDown, ChevronsUp, ChevronUp, Equal, Search, Sparkles, SquareCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Badge di stato centralizzati: etichette in italiano + colori semantici.
 * Unica fonte di verità per come gli stati (cliente, lead, progetto, task,
 * preventivo, fattura, pagamento, ecc.) vengono mostrati in UI.
 */

export type Tone =
  | "neutral"
  | "muted"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "accent"
  | "orange";

export const TONE_CLASS: Record<Tone, string> = {
  neutral:
    "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  muted: "bg-muted text-muted-foreground",
  info: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  success:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  warning:
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  danger: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300",
  accent:
    "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  orange: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
};

/**
 * Variante "outline morbido" di TONE_CLASS: bordo e sfondo alla stessa tinta
 * a bassa opacità invece del riempimento pieno (badge stato tabella task,
 * stile data-table). Stessa tassonomia Tone, solo trattamento visivo diverso.
 */
export const SOFT_TONE_CLASS: Record<Tone, string> = {
  neutral: "border-muted-foreground/20 bg-muted text-muted-foreground",
  muted: "border-muted-foreground/20 bg-muted text-muted-foreground",
  info: "border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  success:
    "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning:
    "border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  accent:
    "border-violet-500/20 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  orange: "border-orange-500/20 bg-orange-500/10 text-orange-700 dark:text-orange-300",
};

/**
 * Classi solo-testo per icone colorate a tono (nessuno sfondo): variante
 * "icona" di TONE_CLASS, per glifi come le priorità della lista task.
 * Solo per icone e glifi: su testo le tinte -500/-600 scendono sotto il 4,5:1
 * WCAG AA sul bianco — per il testo c'è TONE_FG_CLASS.
 */
export const TONE_TEXT_CLASS: Record<Tone, string> = {
  neutral: "text-slate-500 dark:text-slate-400",
  muted: "text-slate-400 dark:text-slate-500",
  info: "text-blue-500 dark:text-blue-400",
  success: "text-emerald-600 dark:text-emerald-400",
  warning: "text-amber-500 dark:text-amber-400",
  danger: "text-rose-600 dark:text-rose-400",
  accent: "text-violet-600 dark:text-violet-400",
  orange: "text-orange-600 dark:text-orange-400",
};

/**
 * Testo colorato a tono leggibile sullo sfondo pagina (≥ 4,5:1 WCAG AA in
 * entrambi i temi): importi incassati/da incassare, messaggi di esito,
 * contatori in allarme. Stessa tassonomia Tone, tinta -700 in chiaro e -400
 * in scuro.
 */
export const TONE_FG_CLASS: Record<Tone, string> = {
  neutral: "text-slate-700 dark:text-slate-300",
  muted: "text-muted-foreground",
  info: "text-blue-700 dark:text-blue-400",
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-rose-700 dark:text-rose-400",
  accent: "text-violet-700 dark:text-violet-400",
  orange: "text-orange-700 dark:text-orange-400",
};

/**
 * Riempimento pieno per i segni di stato senza testo: punti, barrette e
 * barre di avanzamento. Non regge testo sopra.
 */
export const TONE_DOT_CLASS: Record<Tone, string> = {
  neutral: "bg-slate-400 dark:bg-slate-500",
  muted: "bg-muted-foreground/50",
  info: "bg-blue-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  accent: "bg-violet-500",
  orange: "bg-orange-500",
};

/**
 * Superficie tinta per i pannelli d'attenzione con contenuto proprio (token da
 * copiare, conferme dell'agente): bordo e fondo del tono, il testo resta
 * `foreground`. Per un avviso di solo testo c'è `Alert` con la variante tono.
 */
export const TONE_PANEL_CLASS: Record<"info" | "success" | "warning" | "danger", string> = {
  info: "border-blue-500/40 bg-blue-500/5",
  success: "border-emerald-500/40 bg-emerald-500/5",
  warning: "border-amber-500/40 bg-amber-500/5",
  danger: "border-rose-500/40 bg-rose-500/5",
};

interface Entry {
  label: string;
  tone: Tone;
}

type StatusMap = Record<string, Entry>;

const CLIENT_STATUS: StatusMap = {
  active: { label: "Attivo", tone: "success" },
  inactive: { label: "Inattivo", tone: "muted" },
  lost: { label: "Perso", tone: "danger" },
  suspended: { label: "Sospeso", tone: "warning" },
  archived: { label: "Archiviato", tone: "neutral" },
};

const CLIENT_TYPE: StatusMap = {
  company: { label: "Azienda", tone: "info" },
  person: { label: "Privato", tone: "accent" },
};

const LEAD_STATUS: StatusMap = {
  new: { label: "Nuovo", tone: "info" },
  contacted: { label: "Contattato", tone: "orange" },
  meeting_scheduled: { label: "Meeting fissato", tone: "accent" },
  quote_sent: { label: "Preventivo inviato", tone: "warning" },
  won: { label: "Vinto", tone: "success" },
  lost: { label: "Perso", tone: "danger" },
  not_interested: { label: "Non interessato", tone: "danger" },
  archived: { label: "Archiviato", tone: "neutral" },
};

const PROJECT_STATUS: StatusMap = {
  draft: { label: "Bozza", tone: "muted" },
  active: { label: "Attivo", tone: "success" },
  paused: { label: "In pausa", tone: "warning" },
  completed: { label: "Completato", tone: "info" },
  cancelled: { label: "Annullato", tone: "danger" },
  archived: { label: "Archiviato", tone: "neutral" },
};

const TASK_STATUS: StatusMap = {
  todo: { label: "Da fare", tone: "neutral" },
  in_progress: { label: "In corso", tone: "info" },
  blocked: { label: "Bloccato", tone: "danger" },
  review: { label: "In revisione", tone: "warning" },
  done: { label: "Fatto", tone: "success" },
  cancelled: { label: "Annullato", tone: "muted" },
  archived: { label: "Archiviato", tone: "neutral" },
};

const TASK_PRIORITY: StatusMap = {
  low: { label: "Bassa", tone: "muted" },
  medium: { label: "Media", tone: "info" },
  high: { label: "Alta", tone: "warning" },
  urgent: { label: "Urgente", tone: "danger" },
};

/** Icona per livello di priorità task — condivisa da lista, dettaglio e modal kanban. */
export const PRIORITY_ICON: Record<string, typeof Equal> = {
  low: ChevronDown,
  medium: Equal,
  high: ChevronUp,
  urgent: ChevronsUp,
};

const TASK_TYPE: StatusMap = {
  task: { label: "Task", tone: "info" },
  bug: { label: "Bug", tone: "danger" },
  feature: { label: "Feature", tone: "success" },
  analysis: { label: "Analisi", tone: "warning" },
  idea: { label: "Idea", tone: "accent" },
};

/** Icona per classificazione task (bug/feature/analisi/idea, stile Jira) — card, modal, dettaglio. */
export const TASK_TYPE_ICON: Record<string, typeof Bug> = {
  task: SquareCheck,
  bug: Bug,
  feature: Bookmark,
  analysis: Search,
  idea: Sparkles,
};

const QUOTE_STATUS: StatusMap = {
  draft: { label: "Bozza", tone: "muted" },
  sent: { label: "Inviato", tone: "info" },
  accepted: { label: "Accettato", tone: "success" },
  invoiced: { label: "Fatturato", tone: "accent" },
  rejected: { label: "Rifiutato", tone: "danger" },
  expired: { label: "Scaduto", tone: "warning" },
  cancelled: { label: "Annullato", tone: "neutral" },
};

const INVOICE_STATUS: StatusMap = {
  draft: { label: "Bozza", tone: "muted" },
  issued: { label: "Emessa", tone: "info" },
  partially_paid: { label: "Parzialmente pagata", tone: "warning" },
  paid: { label: "Pagata", tone: "success" },
  overdue: { label: "Scaduta", tone: "danger" },
  cancelled: { label: "Annullata", tone: "neutral" },
};

const PAYMENT_STATUS: StatusMap = {
  expected: { label: "Atteso", tone: "info" },
  received: { label: "Ricevuto", tone: "success" },
  partial: { label: "Parziale", tone: "warning" },
  failed: { label: "Fallito", tone: "danger" },
  cancelled: { label: "Annullato", tone: "neutral" },
};

const PAYMENT_METHOD: StatusMap = {
  bank_transfer: { label: "Bonifico", tone: "neutral" },
  cash: { label: "Contanti", tone: "neutral" },
  card: { label: "Carta", tone: "neutral" },
  paypal: { label: "PayPal", tone: "info" },
  stripe: { label: "Stripe", tone: "accent" },
  other: { label: "Altro", tone: "neutral" },
};

const EXPENSE_STATUS: StatusMap = {
  draft: { label: "Bozza", tone: "muted" },
  paid: { label: "Pagata", tone: "success" },
};

const MONEY_ACCOUNT_TYPE: StatusMap = {
  company_account: { label: "Conto aziendale", tone: "info" },
  cash: { label: "Cassa", tone: "neutral" },
  founder_wallet: { label: "Portafoglio socio", tone: "accent" },
  receivable: { label: "Crediti", tone: "success" },
  payable: { label: "Debiti", tone: "danger" },
  tax_reserve: { label: "Riserva tasse", tone: "warning" },
  project_budget: { label: "Budget progetto", tone: "info" },
  other: { label: "Altro", tone: "neutral" },
};

const ROLE: StatusMap = {
  owner: { label: "Proprietario", tone: "accent" },
  admin: { label: "Admin", tone: "info" },
  member: { label: "Membro", tone: "neutral" },
};

const COMMUNICATION_KIND: StatusMap = {
  email: { label: "Email", tone: "info" },
  call: { label: "Chiamata", tone: "accent" },
  meeting: { label: "Meeting", tone: "warning" },
};

const COMMUNICATION_DIRECTION: StatusMap = {
  inbound: { label: "In entrata", tone: "info" },
  outbound: { label: "In uscita", tone: "success" },
  internal: { label: "Interna", tone: "neutral" },
};

const CALL_PROPOSAL_STATUS: StatusMap = {
  pending: { label: "In attesa", tone: "warning" },
  confirmed: { label: "Confermata", tone: "success" },
  cancelled: { label: "Annullata", tone: "neutral" },
};

/** Invio ricevuto da una condivisione esterna: "Nuovo" chiede lavoro, "Gestito" si spegne. */
const SHARE_SUBMISSION: StatusMap = {
  new: { label: "Nuovo", tone: "info" },
  handled: { label: "Gestito", tone: "muted" },
};

const USER_ACTIVITY: StatusMap = {
  active: { label: "Attivo", tone: "success" },
  inactive: { label: "Disattivato", tone: "muted" },
};

const FREQUENCY: StatusMap = {
  monthly: { label: "Mensile", tone: "neutral" },
  quarterly: { label: "Trimestrale", tone: "neutral" },
  semiannual: { label: "Semestrale", tone: "neutral" },
  annual: { label: "Annuale", tone: "neutral" },
};

/** Candidato nel percorso di selezione (Colloqui, BOARD-45). */
const CANDIDATE_STATUS: StatusMap = {
  new: { label: "Da contattare", tone: "info" },
  in_progress: { label: "In selezione", tone: "warning" },
  hired: { label: "Assunto", tone: "success" },
  rejected: { label: "Scartato", tone: "danger" },
  withdrawn: { label: "Ritirato", tone: "neutral" },
};

const INTERVIEW_STATUS: StatusMap = {
  scheduled: { label: "Fissato", tone: "info" },
  done: { label: "Fatto", tone: "success" },
  cancelled: { label: "Annullato", tone: "neutral" },
};

const MAPS = {
  client: CLIENT_STATUS,
  clientType: CLIENT_TYPE,
  lead: LEAD_STATUS,
  candidate: CANDIDATE_STATUS,
  interview: INTERVIEW_STATUS,
  project: PROJECT_STATUS,
  task: TASK_STATUS,
  priority: TASK_PRIORITY,
  taskType: TASK_TYPE,
  quote: QUOTE_STATUS,
  invoice: INVOICE_STATUS,
  payment: PAYMENT_STATUS,
  paymentMethod: PAYMENT_METHOD,
  expense: EXPENSE_STATUS,
  moneyAccount: MONEY_ACCOUNT_TYPE,
  role: ROLE,
  communicationKind: COMMUNICATION_KIND,
  communicationDirection: COMMUNICATION_DIRECTION,
  callProposal: CALL_PROPOSAL_STATUS,
  frequency: FREQUENCY,
  shareSubmission: SHARE_SUBMISSION,
  userActivity: USER_ACTIVITY,
} satisfies Record<string, StatusMap>;

export type StatusKind = keyof typeof MAPS;

/** Etichetta italiana per un valore di stato (senza badge). */
export function statusLabel(kind: StatusKind, value: string): string {
  return MAPS[kind][value]?.label ?? value;
}

/**
 * Opzioni `{ value, label }` per i menu select, nell'ordine di definizione
 * (che rispecchia l'ordine degli enum). Unica fonte per filtri e form.
 */
export function statusOptions(
  kind: StatusKind,
  exclude: string[] = [],
): { value: string; label: string }[] {
  return Object.entries(MAPS[kind])
    .filter(([value]) => !exclude.includes(value))
    .map(([value, { label }]) => ({ value, label }));
}

/** Badge di stato colorato con etichetta italiana. */
export function StatusBadge({
  kind,
  value,
  className,
}: {
  kind: StatusKind;
  value: string;
  className?: string;
}) {
  const entry = MAPS[kind][value];
  const tone = entry?.tone ?? "neutral";
  return (
    <Badge className={cn("border-transparent", TONE_CLASS[tone], className)}>
      {entry?.label ?? value}
    </Badge>
  );
}

/**
 * Tone semantico di un valore di stato: per costruire chip/trigger custom
 * (es. la tendina-stato della lista task) mantenendo status-badge come
 * unica fonte di verità per i colori.
 */
export function statusTone(kind: StatusKind, value: string): Tone {
  return MAPS[kind][value]?.tone ?? "neutral";
}
