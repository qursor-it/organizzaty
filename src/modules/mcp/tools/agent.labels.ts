/**
 * Etichette leggibili di tutti i tool del sistema agente: quelli della chat
 * in-app (registro in agent.tools.ts + gruppi agent.tools.<gruppo>.ts) più
 * gli esclusivi del connettore MCP (mcp.tools.ts), che riusa lo stesso
 * `AgentToolDef` — unica fonte di verità, condivisa tra server
 * (`agent.toolkit.ts`, che tipizza `AgentToolDef.name` su `AgentToolName`) e
 * client (`agent-chat.tsx`, per i chip di attività). File volutamente senza
 * dipendenze — il client non può importare `agent.tools.ts` (tira dentro i
 * service/Prisma), il server sì. Un tool nuovo con un nome assente da questa
 * mappa non compila: niente più etichette dimenticate. Le etichette MCP
 * oggi non sono renderizzate da nessuna UI (il connettore MCP mostra i suoi
 * tool coi propri mezzi) — restano qui solo per il vincolo di tipo unico.
 */
export const TOOL_LABELS = {
  cerca: "Ricerca",
  quadro_task: "Quadro task",
  lista_task: "Elenco task",
  leggi_task: "Lettura task",
  scheda_cliente: "Scheda cliente",
  clienti_da_ricontattare: "Clienti da ricontattare",
  lista_note: "Note",
  lista_cartelle_note: "Cartelle note",
  lista_comunicazioni: "Comunicazioni",
  leggi_comunicazione: "Lettura comunicazione",
  lista_email: "Email",
  crea_task: "Creazione task",
  aggiorna_task: "Aggiornamento task",
  registra_ore: "Registrazione ore",
  crea_nota: "Creazione nota",
  aggiungi_commento: "Commento",
  aggiorna_nota: "Aggiornamento nota",
  crea_cliente: "Creazione cliente",
  aggiorna_cliente: "Aggiornamento cliente",
  crea_contatto: "Creazione contatto",
  aggiorna_contatto: "Aggiornamento contatto",
  lista_progetti: "Progetti",
  crea_progetto: "Creazione progetto",
  aggiorna_progetto: "Aggiornamento progetto",
  lista_incassi: "Incassi",
  crea_incasso: "Registrazione incasso",
  aggiorna_incasso: "Aggiornamento incasso",
  lista_spese: "Spese",
  crea_spesa: "Registrazione spesa",
  aggiorna_spesa: "Aggiornamento spesa",
  lista_incassi_ricorrenti: "Incassi ricorrenti",
  crea_incasso_ricorrente: "Creazione incasso ricorrente",
  aggiorna_incasso_ricorrente: "Aggiornamento incasso ricorrente",
  lista_costi_fissi: "Costi fissi",
  crea_costo_fisso: "Creazione costo fisso",
  aggiorna_costo_fisso: "Aggiornamento costo fisso",
  lista_audit: "Audit log",
  // Calendario (agent.tools.calendario.ts)
  lista_eventi: "Eventi calendario",
  leggi_evento: "Dettaglio evento",
  crea_evento: "Creazione evento",
  aggiorna_evento: "Aggiornamento evento",
  rispondi_evento: "Risposta a invito",
  // Attività personali (agent.tools.attivita.ts)
  lista_attivita: "Attività",
  crea_attivita: "Creazione attività",
  aggiorna_attivita: "Aggiornamento attività",
  promuovi_attivita_a_task: "Attività promossa a task",
  // Proposte di call (agent.tools.proposte.ts)
  lista_proposte_call: "Proposte di call",
  crea_proposta_call: "Creazione proposta di call",
  conferma_slot: "Conferma slot call",
  annulla_proposta_call: "Annullamento proposta di call",
  // Lead (agent.tools.lead.ts)
  lista_lead: "Lead",
  scheda_lead: "Scheda lead",
  lead_da_ricontattare: "Lead da ricontattare",
  crea_lead: "Creazione lead",
  aggiorna_lead: "Aggiornamento lead",
  converti_lead: "Conversione lead in cliente",
  // Preventivi (agent.tools.preventivi.ts)
  lista_preventivi: "Preventivi",
  leggi_preventivo: "Dettaglio preventivo",
  preventivi_senza_fattura: "Preventivi senza fattura",
  crea_preventivo: "Creazione preventivo",
  aggiorna_preventivo: "Aggiornamento preventivo",
  compila_preventivo: "Compilazione preventivo",
  cambia_stato_preventivo: "Cambio stato preventivo",
  cambia_attribuzione_preventivo: "Cambio emittente/creatore preventivo",
  genera_pdf_preventivo: "PDF preventivo",
  elimina_preventivo: "Eliminazione preventivo",
  // Fatture (agent.tools.fatture.ts)
  lista_fatture: "Fatture",
  leggi_fattura: "Dettaglio fattura",
  crea_fattura: "Creazione fattura",
  crea_fattura_da_preventivo: "Fattura da preventivo",
  aggiorna_fattura: "Aggiornamento fattura",
  cambia_stato_fattura: "Cambio stato fattura",
  // Soldi, sola lettura (agent.tools.soldi.ts)
  saldo_conti: "Saldi conti",
  finanza_personale: "Finanza personale",
  lista_movimenti: "Movimenti",
  estratto_conto: "Estratto conto",
  // Visione d'insieme (agent.tools.visione.ts)
  quadro_generale: "Quadro generale",
  previsione_finanziaria: "Previsione finanziaria",
  timeline_cliente: "Timeline cliente",
  // Letture di contesto (agent.tools.letture.ts)
  leggi_nota: "Lettura nota",
  lista_commenti: "Commenti",
  lista_utenti: "Elenco utenti",
  lista_allegati: "Allegati",
  // Esclusivi del connettore MCP (mcp.tools.ts) — vedi commento sopra.
  lista_workspace: "Board kanban",
  whoami: "Account collegato",
  lista_import: "Import precedenti",
  importa_documento: "Importazione documento",
} as const;

/** Nome di tool valido: chiave di `TOOL_LABELS`. */
export type AgentToolName = keyof typeof TOOL_LABELS;

/**
 * Etichetta leggibile per un nome di tool arrivato dallo stream (`string`
 * generico, non necessariamente un `AgentToolName` — es. un tool dinamico):
 * fallback sicuro sul nome tecnico se non è in mappa.
 */
export function toolLabel(name: string): string {
  return (TOOL_LABELS as Record<string, string>)[name] ?? name;
}
