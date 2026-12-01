import {
  Banknote,
  Building2,
  Calendar,
  CircleCheck,
  Code2,
  Contact,
  CreditCard,
  FileText,
  FolderOpen,
  Gauge,
  KanbanSquare,
  LayoutDashboard,
  Library,
  ListChecks,
  type LucideIcon,
  Mail,
  PiggyBank,
  Receipt,
  Repeat,
  ScrollText,
  Settings,
  Share2,
  SquareUser,
  StickyNote,
  Target,
  TrendingUp,
  UserSearch,
  Users,
  Wallet,
} from "lucide-react";
import {
  meetsLevel,
  type ModuleAccessLevelKey,
  type ModuleKey,
} from "@/lib/access-control/modules";

/** Chi vede una voce di menu o un comando della palette. */
export type NavPermission =
  | "any"
  | "owner"
  | { module: ModuleKey; level: ModuleAccessLevelKey };

/**
 * Permessi dell'utente per menu e palette, passati dal layout (server) al
 * client. `moduleAccess` è già risolto da `resolveEffectiveAccess`: l'owner è a
 * "manage" e i moduli fuori edizione a "none", quindi qui non serve il
 * passe-partout dell'owner.
 */
export interface NavAccess {
  isOwner: boolean;
  moduleAccess: Partial<Record<ModuleKey, ModuleAccessLevelKey>>;
}

/** Unico filtro di menu e palette. */
export function isNavAllowed(
  { permission = "any" }: { permission?: NavPermission },
  access: NavAccess,
): boolean {
  if (permission === "any") return true;
  if (permission === "owner") return access.isOwner;
  return meetsLevel(access.moduleAccess[permission.module] ?? "none", permission.level);
}

export interface NavItem {
  title: string;
  /**
   * Assente solo sulle voci madri che raggruppano e basta (es. "Contatti"): non
   * aprono una pagina, si espandono sulle sottovoci.
   */
  url?: string;
  /**
   * Prefisso da usare per l'evidenziazione quando non coincide con `url`.
   * Serve alla voce Dashboard, che punta a `/dashboard` (dove si sceglie
   * quale delle due aprire) ma non deve risultare attiva su ogni pagina
   * dell'app, che di `/dashboard/` è tutta figlia.
   */
  activePrefix?: string;
  icon?: LucideIcon;
  subItems?: NavItem[];
  /** Chi vede la voce, in menu e palette (vedi isNavAllowed). Assente = tutti. */
  permission?: NavPermission;
}

export interface NavGroup {
  id: number;
  label?: string;
  items: NavItem[];
}

export const sidebarItems: NavGroup[] = [
  {
    id: 1,
    items: [
      {
        // `/dashboard` e non `/dashboard/overview`: è lì che si decide quale
        // delle due dashboard aprire, secondo la preferenza del profilo
        // (e su telefono il planner, come da sempre).
        title: "Dashboard",
        url: "/dashboard",
        activePrefix: "/dashboard/overview",
        icon: LayoutDashboard,
      },
    ],
  },
  {
    id: 2,
    label: "Commerciale",
    items: [
      {
        title: "Contatti",
        icon: Contact,
        subItems: [
          {
            title: "Clienti",
            url: "/dashboard/clienti",
            icon: Building2,
          },
          {
            title: "Clienti potenziali",
            url: "/dashboard/lead",
            permission: { module: "leads", level: "read" },
            icon: Target,
          },
          {
            title: "Colloqui",
            url: "/dashboard/colloqui",
            permission: { module: "candidates", level: "read" },
            icon: UserSearch,
          },
        ],
      },
      {
        title: "Preventivi",
        url: "/dashboard/preventivi",
        permission: { module: "quotes", level: "read" },
        icon: FileText,
      },
      {
        title: "Fatture",
        url: "/dashboard/fatture",
        permission: { module: "invoices", level: "read" },
        icon: Receipt,
      },
    ],
  },
  {
    id: 3,
    label: "Lavoro",
    items: [
      {
        title: "Progetti",
        url: "/dashboard/progetti",
        permission: { module: "projects", level: "read" },
        icon: Gauge,
      },
      {
        title: "Task",
        url: "/dashboard/task",
        permission: { module: "tasks", level: "read" },
        icon: ListChecks,
      },
      {
        title: "Kanban",
        url: "/dashboard/kanban",
        permission: { module: "tasks", level: "read" },
        icon: KanbanSquare,
      },
      {
        title: "Calendario",
        url: "/dashboard/calendario",
        permission: { module: "calendar", level: "read" },
        icon: Calendar,
      },
      {
        title: "Attività",
        url: "/dashboard/attivita",
        icon: CircleCheck,
      },
    ],
  },
  {
    id: 4,
    label: "Strumenti",
    items: [
      {
        title: "Email",
        url: "/dashboard/email",
        permission: { module: "email_accounts", level: "read" },
        icon: Mail,
      },
      {
        title: "File",
        url: "/dashboard/file",
        permission: { module: "attachments", level: "read" },
        icon: FolderOpen,
        subItems: [
          {
            title: "Condivisioni",
            url: "/dashboard/condivisioni",
            permission: { module: "file_shares", level: "read" },
            icon: Share2,
          },
        ],
      },
      {
        title: "Note",
        url: "/dashboard/note",
        permission: { module: "notes", level: "read" },
        icon: StickyNote,
        subItems: [
          {
            // La Knowledge Base eredita il modulo notes: si spegne con le note.
            title: "Knowledge Base",
            url: "/dashboard/knowledge",
            permission: { module: "notes", level: "read" },
            icon: Library,
          },
        ],
      },
    ],
  },
  {
    id: 5,
    label: "Finanza",
    items: [
      {
        title: "Incassi",
        url: "/dashboard/pagamenti",
        permission: { module: "payments", level: "read" },
        icon: Banknote,
        subItems: [
          {
            title: "Incassi ricorrenti",
            url: "/dashboard/incassi-ricorrenti",
            permission: { module: "recurring_incomes", level: "manage" },
            icon: Repeat,
          },
        ],
      },
      {
        title: "Spese",
        url: "/dashboard/spese",
        permission: { module: "expenses", level: "read" },
        icon: CreditCard,
        subItems: [
          {
            title: "Spese ricorrenti",
            url: "/dashboard/costi-fissi",
            permission: { module: "fixed_costs", level: "read" },
            icon: Repeat,
          },
        ],
      },
      {
        title: "Conti & Movimenti",
        url: "/dashboard/soldi",
        permission: { module: "money", level: "read" },
        icon: Wallet,
        subItems: [
          {
            title: "Prospettive",
            url: "/dashboard/prospettive",
            permission: { module: "forecast", level: "read" },
            icon: TrendingUp,
          },
        ],
      },
    ],
  },
  {
    id: 6,
    label: "Personale",
    items: [
      {
        title: "Kanban personale",
        url: "/dashboard/kanban-personale",
        permission: { module: "tasks", level: "read" },
        icon: SquareUser,
      },
      {
        title: "Finanza personale",
        url: "/dashboard/finanza-personale",
        permission: { module: "personal_finance", level: "write" },
        icon: PiggyBank,
      },
    ],
  },
  {
    id: 7,
    items: [
      {
        title: "Impostazioni",
        url: "/dashboard/impostazioni",
        permission: { module: "settings", level: "read" },
        icon: Settings,
        subItems: [
          {
            title: "Utenti",
            url: "/dashboard/utenti",
            permission: { module: "users", level: "read" },
            icon: Users,
          },
          {
            title: "Audit log",
            url: "/dashboard/audit",
            permission: { module: "audit", level: "read" },
            icon: ScrollText,
          },
          {
            title: "API",
            url: "/dashboard/api",
            permission: "owner",
            icon: Code2,
          },
        ],
      },
    ],
  },
];
