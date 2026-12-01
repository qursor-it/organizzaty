/**
 * Etichetta della sezione per un percorso della dashboard: la mostra la
 * topbar. Si guarda solo il primo livello (/dashboard/<sezione>), così le
 * pagine di dettaglio ereditano l'etichetta della loro sezione.
 */
const LABELS: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/dashboard/overview": "Dashboard",
  "/dashboard/clienti": "Clienti",
  "/dashboard/lead": "Lead",
  "/dashboard/colloqui": "Colloqui",
  "/dashboard/preventivi": "Preventivi",
  "/dashboard/progetti": "Progetti",
  "/dashboard/task": "Task",
  "/dashboard/kanban": "Kanban",
  "/dashboard/kanban-personale": "Kanban personale",
  "/dashboard/calendario": "Calendario",
  "/dashboard/attivita": "Attività",
  "/dashboard/fatture": "Fatture",
  "/dashboard/pagamenti": "Incassi",
  "/dashboard/incassi-ricorrenti": "Incassi ricorrenti",
  "/dashboard/soldi": "Conti & Movimenti",
  "/dashboard/spese": "Spese",
  "/dashboard/costi-fissi": "Costi fissi",
  "/dashboard/prospettive": "Prospettive",
  "/dashboard/finanza-personale": "Finanza personale",
  "/dashboard/note": "Note",
  "/dashboard/knowledge": "Knowledge Base",
  "/dashboard/file": "Gestione File",
  "/dashboard/condivisioni": "Condivisioni",
  "/dashboard/cerca": "Ricerca",
  "/dashboard/audit": "Audit log",
  "/dashboard/utenti": "Utenti",
  "/dashboard/profilo": "Profilo",
  "/dashboard/impostazioni": "Impostazioni",
  "/dashboard/email": "Email",
  "/dashboard/api": "API",
};

export function routeLabel(pathname: string): string {
  const base = "/" + pathname.split("/").slice(1, 3).join("/");
  return LABELS[base] ?? "Organizzaty";
}
