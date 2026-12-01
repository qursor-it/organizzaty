import type { Tone } from "@/lib/status-badge";

/**
 * Tipi e costanti dell'audit log (vedi docs/roadmap/v1/done/13-audit-log.md).
 *
 * L'elenco delle azioni è chiuso: ogni operazione sensibile usa una di queste
 * costanti, così la lettura/filtro (Step 21) lavora su valori noti.
 */

export const AUDIT_ACTIONS = [
  "client.created",
  "client.updated",
  "client.archived",
  "client.deleted",
  "lead.converted",
  "lead.deleted",
  "candidate.deleted",
  "interview.deleted",
  "quote.created",
  "quote.updated",
  "quote.status_changed",
  "quote.attribution_changed",
  "quote.document_updated",
  "quote.texts_updated",
  "quote.deleted",
  // Versione immutabile del documento preventivo (quote-version.service.ts):
  // è il documento che va al cliente, congelato e stampato — chi lo emette e
  // quando deve restare scritto.
  "quote.version_created",
  "quote.duplicated",
  // Libreria clausole preventivo: il contenuto pescato qui finisce dentro i
  // documenti inviati ai clienti, quindi chi la cambia lascia traccia.
  "quote_clause_template.created",
  "quote_clause_template.updated",
  "quote_clause_template.deleted",
  "invoice.created",
  "invoice.updated",
  "invoice.status_changed",
  "invoice.quote_linked",
  "invoice.duplicated",
  "payment.created",
  "payment.updated",
  "payment.deleted",
  "money_account.created",
  "money_account.updated",
  "money_movement.created",
  "money_movement.updated",
  "money_movement.deleted",
  "expense.created",
  "expense.updated",
  "expense.deleted",
  "expense.paid",
  "fixed_cost.created",
  "fixed_cost.updated",
  "fixed_cost.deleted",
  "fixed_cost.expense_generated",
  "recurring_income.created",
  "recurring_income.updated",
  "recurring_income.deleted",
  "user.created",
  "user.created_direct",
  // Registrazione aperta (C1): l'utente nasce dalla conferma dell'email, non da un invito.
  "user.registered",
  "user.role_changed",
  // Uscita di un membro dall'azienda (C2): senza nome ne' email, id e conteggi.
  "organization.member_left",
  "user.password_reset",
  // M5: un owner ha superato il tetto giornaliero di indirizzi sondati; mai l'indirizzo nel payload.
  "user.email_probe_limited",
  // Inviti per email: mai il token ne' il suo hash nel payload.
  "invitation.sent",
  "invitation.resent",
  "invitation.revoked",
  "invitation.accepted",
  "user.module_access_changed",
  "user.service_account_created",
  "user.signature_updated",
  "user.signature_removed",
  "settings.updated",
  "settings.invoicing_mode_changed",
  "settings.company_identity_updated",
  "settings.modules_updated",
  "settings.company_numbering_updated",
  // Agente AI in-app, rimosso il 2026-11-07: non più emesse, restano per leggere lo storico.
  "settings.ai_enabled",
  "settings.ai_disabled",
  "settings.openrouter_key_changed",
  // "Esporta i dati": una copia
  // di tutto il database e dei file esce dall'app. Senza payload: l'entityId
  // è il nome dell'archivio, il percorso (con il nome utente di Windows) no.
  "data.exported",
  "api_token.created",
  "api_token.revoked",
  // Finanza personale: gli eventi vengono registrati SENZA payload before/after
  // (l'audit è leggibile dall'owner: niente importi/contenuti privati dentro).
  "personal_client.created",
  "personal_client.updated",
  "personal_client.deleted",
  "personal_invoice.created",
  "personal_invoice.updated",
  "personal_invoice.status_changed",
  "personal_invoice.paid_at_changed",
  "personal_invoice.deleted",
  "personal_tax_payment.created",
  "personal_tax_payment.deleted",
  "personal_finance.rates_updated",
  "personal_finance.accounts_updated",
  // Creazione di un conto PERSONALE (MoneyAccount con ownerUserId): a
  // differenza delle altre azioni "personal_*" porta il payload before/after
  // (money_account.created lo fa già per i conti aziendali, ed è lo stesso
  // tipo di entità sotto audit).
  "personal_account.created",
  // Scritta dal sidecar collaborativo (services/collab/hooks.ts), non dai
  // service: una entry per sessione di editing, non per battuta.
  "collab.edit",
  // Import di un documento (connettore Claude): una entry per `apply`, mai per
  // un `plan`. E' la difesa che rende visibile l'abuso di un token — vedi
  // docs/epic/connettore-claude-mcp.md, rischio 5.
  "doc_import.applied",
  // Task e note: il ciclo di vita completo, scritto dai loro service e quindi
  // per QUALUNQUE canale — UI, API, agente in-app, connettore MCP. Senza
  // queste, una scrittura fatta da un agente esterno non lasciava traccia: il
  // registro mostrava un import di massa ma non i venti `aggiorna_task` che
  // potevano seguirlo. Il riordino della board resta fuori di proposito
  // (`reorderBoardTasks`): è un gesto continuo, non una decisione.
  "task.created",
  "task.updated",
  "task.deleted",
  "task.archived",
  "task.restored",
  "note.created",
  "note.updated",
  "note.deleted",
  "note.restored",
  "note.duplicated",
  "note.visibility_changed",
  // I commenti sono una superficie di scrittura del connettore
  // (`aggiungi_commento`) e fanno partire notifiche: senza audit, un agente
  // esterno poteva scrivere sulle schede senza lasciare riga.
  "comment.created",
  "comment.deleted",
  "email_account.create",
  "email_account.update",
  "email_account.delete",
  // Collegamento manuale di un'email della casella a un cliente o a un lead:
  // decide in quale scheda (e timeline) finisce la corrispondenza.
  "communication.linked",
  "communication.unlinked",
  // Condivisioni file esterne: ogni gesto che cambia chi può arrivare ai file
  // da fuori. `password_changed` è registrata SENZA payload — né la password
  // né il suo hash entrano mai nel registro, che è leggibile da owner/admin.
  "file_share.created",
  "file_share.updated",
  "file_share.password_changed",
  "file_share.revoked",
  "file_share.restored",
  "file_share.deleted",
  // File messi nel link e invii ricevuti: il payload porta il NOME del file,
  // mai il contenuto.
  "file_share.file_added",
  "file_share.file_removed",
  // Unica azione del registro scritta SENZA utente (`userId: null`, canale
  // "public"): l'autore è l'esterno che ha caricato, e di lui resta il nome
  // dichiarato nel payload, non un account.
  "file_share.submission_received",
  "file_share.submission_assigned",
  "file_share.submission_deleted",
  // Esportazione dell'azienda (modules/exports): chi la chiede, quando finisce e
  // se fallisce. Senza payload: mai il contenuto dell'archivio, ne' i conteggi
  // delle righe private escluse.
  "organization.export.requested",
  "organization.export.completed",
  "organization.export.failed",
  "organization.export.downloaded",
  // Importazione dell'azienda (modules/imports): solo conteggi, mai il nome del file.
  "organization.import.started",
  "organization.import.uploaded",
  "organization.import.aborted",
  "organization.import.completed",
  "organization.import.failed",
  // Cancellazione dell'azienda (C2): richiesta e annullo. Senza nomi: id e date.
  "organization.deletion_requested",
  "organization.deletion_cancelled",
  // Piano dell'azienda (modules/subscriptions): chi cambia limiti e stato.
  "subscription.overrides_changed",
  "subscription.status_changed",
  // Fasce e impostazioni di piattaforma (valori commerciali): scritte nel registro di Qursor.
  "plan.limits_changed",
  "platform_settings.changed",
  // Secondo fattore: attivato, rigenerato, disattivato dall'utente; senza payload, mai il
  // segreto ne' i codici.
  "totp.enabled",
  "totp.recovery_regenerated",
  "totp.disabled",
  // azzerato dal supporto di Organizzaty: senza utente, il nome dell'operatore sta in `after.operatorName`
  "totp.reset",
  // Consenso dell'owner all'accesso del supporto (B5b): senza payload, mai i dati letti.
  "support.access_granted",
  "support.access_revoked",
  // Scritta all'apertura di una sessione di supporto (task 15): la scheda delle Impostazioni la elenca.
  "support.session_started",
  "support.session_ended",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Etichette italiane delle azioni. Il tipo `Record<AuditAction, string>` è
 * volutamente esaustivo: aggiungere un'azione ad `AUDIT_ACTIONS` senza
 * tradurla rompe il typecheck, invece di far comparire in UI la chiave grezza
 * (com'era prima, quando la mappa viveva nella pagina e ne mancavano 14).
 */
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "client.created": "Cliente creato",
  "client.updated": "Cliente aggiornato",
  "client.archived": "Cliente archiviato",
  "client.deleted": "Cliente eliminato",
  "lead.converted": "Lead convertito in cliente",
  "lead.deleted": "Lead eliminato",
  "candidate.deleted": "Candidato eliminato",
  "interview.deleted": "Colloquio eliminato",
  "quote.created": "Preventivo creato",
  "quote.updated": "Preventivo aggiornato",
  "quote.status_changed": "Stato preventivo cambiato",
  "quote.attribution_changed": "Emittente/creatore preventivo cambiato",
  "quote.document_updated": "Documento preventivo aggiornato",
  "quote.texts_updated": "Note/termini preventivo aggiornati",
  "quote.deleted": "Preventivo eliminato",
  "quote.version_created": "Versione preventivo creata",
  "quote.duplicated": "Preventivo duplicato",
  "quote_clause_template.created": "Clausola di libreria creata",
  "quote_clause_template.updated": "Clausola di libreria aggiornata",
  "quote_clause_template.deleted": "Clausola di libreria eliminata",
  "invoice.created": "Fattura creata",
  "invoice.updated": "Fattura aggiornata",
  "invoice.status_changed": "Stato fattura cambiato",
  "invoice.quote_linked": "Preventivo collegato a fattura",
  "invoice.duplicated": "Fattura duplicata",
  "payment.created": "Pagamento registrato",
  "payment.updated": "Pagamento aggiornato",
  "payment.deleted": "Pagamento eliminato",
  "money_account.created": "Conto creato",
  "money_account.updated": "Conto aggiornato",
  "money_movement.created": "Movimento creato",
  "money_movement.updated": "Movimento aggiornato",
  "money_movement.deleted": "Movimento eliminato",
  "expense.created": "Spesa creata",
  "expense.updated": "Spesa aggiornata",
  "expense.deleted": "Spesa eliminata",
  "expense.paid": "Spesa pagata",
  "fixed_cost.created": "Costo fisso creato",
  "fixed_cost.updated": "Costo fisso aggiornato",
  "fixed_cost.deleted": "Costo fisso eliminato",
  "fixed_cost.expense_generated": "Spesa generata da costo fisso",
  "recurring_income.created": "Entrata ricorrente creata",
  "recurring_income.updated": "Entrata ricorrente aggiornata",
  "recurring_income.deleted": "Entrata ricorrente eliminata",
  "user.created": "Utente creato",
  "user.created_direct": "Utente creato con password",
  "user.registered": "Utente registrato",
  "user.role_changed": "Ruolo utente cambiato",
  "organization.member_left": "Membro uscito dall'azienda",
  "user.password_reset": "Password reimpostata con il link di recupero",
  "user.email_probe_limited": "Troppi indirizzi sondati",
  "invitation.sent": "Invito inviato",
  "invitation.resent": "Invito rinviato",
  "invitation.revoked": "Invito revocato",
  "invitation.accepted": "Invito accettato",
  "user.module_access_changed": "Accessi ai moduli cambiati",
  "user.service_account_created": "Service account creato",
  "user.signature_updated": "Firma caricata",
  "user.signature_removed": "Firma rimossa",
  "settings.updated": "Impostazioni aggiornate",
  "settings.invoicing_mode_changed": "Modalità di fatturazione cambiata",
  "settings.company_identity_updated": "Dati dell'azienda aggiornati",
  "settings.modules_updated": "Moduli accesi o spenti",
  "settings.company_numbering_updated": "Numerazione dell'azienda aggiornata",
  "settings.ai_enabled": "Agente AI acceso",
  "settings.ai_disabled": "Agente AI spento",
  "settings.openrouter_key_changed": "Chiave OpenRouter dell'azienda cambiata",
  "data.exported": "Dati esportati",
  "organization.export.requested": "Esportazione dell'azienda richiesta",
  "organization.export.completed": "Esportazione dell'azienda completata",
  "organization.export.failed": "Esportazione dell'azienda non riuscita",
  "organization.export.downloaded": "Archivio dell'azienda scaricato",
  "organization.import.started": "Importazione dell'azienda avviata",
  "organization.import.uploaded": "Archivio da importare caricato",
  "organization.import.aborted": "Importazione dell'azienda annullata",
  "organization.import.completed": "Importazione dell'azienda completata",
  "organization.import.failed": "Importazione dell'azienda non riuscita",
  "organization.deletion_requested": "Cancellazione dell'azienda richiesta",
  "organization.deletion_cancelled": "Cancellazione dell'azienda annullata",
  "subscription.overrides_changed": "Limiti dell'abbonamento cambiati",
  "subscription.status_changed": "Stato dell'abbonamento cambiato",
  "plan.limits_changed": "Limiti della fascia cambiati",
  "platform_settings.changed": "Impostazioni di piattaforma cambiate",
  "totp.enabled": "Secondo fattore attivato",
  "totp.recovery_regenerated": "Codici di recupero rigenerati",
  "totp.disabled": "Secondo fattore disattivato",
  "totp.reset": "Secondo fattore azzerato dal supporto",
  "support.access_granted": "Accesso del supporto attivato",
  "support.access_revoked": "Accesso del supporto revocato",
  "support.session_started": "Ingresso del supporto",
  "support.session_ended": "Uscita del supporto",
  "api_token.created": "Token API creato",
  "api_token.revoked": "Token API revocato",
  "personal_client.created": "Cliente personale creato",
  "personal_client.updated": "Cliente personale aggiornato",
  "personal_client.deleted": "Cliente personale eliminato",
  "personal_invoice.created": "Fattura personale creata",
  "personal_invoice.updated": "Fattura personale aggiornata",
  "personal_invoice.status_changed": "Stato fattura personale cambiato",
  "personal_invoice.paid_at_changed": "Data incasso fattura personale cambiata",
  "personal_invoice.deleted": "Fattura personale eliminata",
  "personal_tax_payment.created": "Versamento fiscale registrato",
  "personal_tax_payment.deleted": "Versamento fiscale eliminato",
  "personal_finance.rates_updated": "Aliquote personali aggiornate",
  "personal_finance.accounts_updated": "Conti personali aggiornati",
  "personal_account.created": "Conto personale creato",
  "collab.edit": "Contenuto modificato",
  "doc_import.applied": "Documento importato",
  "task.created": "Task creato",
  "task.updated": "Task aggiornato",
  "task.deleted": "Task eliminato",
  "task.archived": "Task archiviato",
  "task.restored": "Task ripristinato",
  "note.created": "Nota creata",
  "note.updated": "Nota aggiornata",
  "note.deleted": "Nota eliminata",
  "note.restored": "Nota ripristinata",
  "note.duplicated": "Nota duplicata",
  "note.visibility_changed": "Visibilità nota cambiata",
  "comment.created": "Commento aggiunto",
  "comment.deleted": "Commento eliminato",
  "email_account.create": "Account email aggiunto",
  "email_account.update": "Account email aggiornato",
  "email_account.delete": "Account email rimosso",
  "communication.linked": "Email collegata",
  "communication.unlinked": "Email scollegata",
  "file_share.created": "Condivisione file creata",
  "file_share.updated": "Condivisione file aggiornata",
  "file_share.password_changed": "Password condivisione cambiata",
  "file_share.revoked": "Condivisione revocata",
  "file_share.restored": "Condivisione riattivata",
  "file_share.deleted": "Condivisione eliminata",
  "file_share.file_added": "File aggiunto alla condivisione",
  "file_share.file_removed": "File rimosso dalla condivisione",
  "file_share.submission_received": "File ricevuti da una condivisione",
  "file_share.submission_assigned": "Invio assegnato a un cliente",
  "file_share.submission_deleted": "Invio eliminato",
};

/** Etichetta di un'azione; se sconosciuta ritorna la chiave grezza. */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action as AuditAction] ?? action;
}

/**
 * Colore del badge per famiglia di azione: la coda della chiave dice già di
 * che tipo di operazione si tratta, quindi il registro si legge a colpo
 * d'occhio senza una tabella di colori da imparare a memoria. Stessa
 * tassonomia `Tone` dei badge di stato del resto dell'app.
 */
export function auditActionTone(action: string): Tone {
  const suffisso = action.slice(action.indexOf(".") + 1);
  if (suffisso === "deleted" || suffisso === "revoked") return "danger";
  if (suffisso === "created" || suffisso === "converted") return "success";
  if (suffisso === "archived") return "neutral";
  if (suffisso === "status_changed") return "warning";
  if (suffisso === "updated" || suffisso === "edit") return "info";
  // Azioni fuori dagli schemi (paid, quote_linked, expense_generated,
  // role_changed, rates_updated…): tono distinto, non sono modifiche banali.
  return "accent";
}

/**
 * Entità che compaiono nell'audit, con etichetta italiana. L'elenco è
 * ricavato dalle scritture reali dei service: prima la pagina proponeva
 * "Settings" (che non esiste: il valore scritto è "AppSettings") e ometteva
 * tutte le entità della finanza personale, quindi due filtri su tre erano
 * inutilizzabili.
 */
export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  Client: "Cliente",
  Lead: "Lead",
  Candidate: "Candidato",
  Interview: "Colloquio",
  Project: "Progetto",
  Task: "Task",
  Note: "Nota",
  Comment: "Commento",
  Communication: "Comunicazione",
  Quote: "Preventivo",
  QuoteClauseTemplate: "Clausola di libreria",
  Invoice: "Fattura",
  Payment: "Pagamento",
  MoneyAccount: "Conto",
  MoneyMovement: "Movimento",
  Expense: "Spesa",
  FixedCost: "Costo fisso",
  RecurringIncome: "Entrata ricorrente",
  User: "Utente",
  Invitation: "Invito",
  ApiToken: "Token API",
  AppSettings: "Impostazioni",
  // Non è un modello Prisma: l'entityId è il nome dell'archivio esportato.
  DataExport: "Esportazione dati",
  ExportJob: "Esportazione dell'azienda",
  Subscription: "Abbonamento",
  Plan: "Fascia",
  PlatformSettings: "Impostazioni di piattaforma",
  SupportAccessGrant: "Accesso del supporto",
  PersonalClient: "Cliente personale",
  PersonalInvoice: "Fattura personale",
  PersonalTaxPayment: "Versamento fiscale",
  UserProfile: "Profilo personale",
  // Non e' un modello Prisma: l'entityId e' il `source.ref` del documento
  // importato, cosi' il registro risponde a "cosa ha scritto quel documento".
  DocImport: "Import documento",
  EmailAccount: "Account email",
  // Nome del modello, come ogni altra voce: da non confondere con
  // l'`entityType` delle righe Attachment di una share, che è "file_share"
  // minuscolo perché segue la convenzione di ATTACHMENT_ENTITY_TYPES.
  FileShare: "Condivisione file",
  // Gli invii ricevuti sono entità a sé: un gesto sull'inbox non è un gesto
  // sul link, e il filtro per entità deve poterli separare.
  FileShareSubmission: "Invio ricevuto",
};

export const AUDIT_ENTITY_TYPES = Object.keys(AUDIT_ENTITY_LABELS);

/**
 * Nomi storici della stessa entità. Il sidecar collaborativo scriveva
 * l'entityType con l'accessor Prisma (`client`, `quote`, ...) invece del nome
 * del modello: le entry già in archivio restano leggibili e, soprattutto,
 * continuano a rispondere al filtro per entità e all'esclusione di sicurezza.
 */
const AUDIT_ENTITY_ALIASES: Record<string, string[]> = {
  Client: ["client"],
  Lead: ["lead"],
  Project: ["project"],
  Task: ["task"],
  Note: ["note"],
  Communication: ["communication"],
  Quote: ["quote"],
  Invoice: ["invoice"],
};

/** Tutti i valori di `entityType` che indicano l'entità data (canonico + storici). */
export function auditEntityTypeValues(entityType: string): string[] {
  return [entityType, ...(AUDIT_ENTITY_ALIASES[entityType] ?? [])];
}

/** Etichetta di un'entità; se sconosciuta ritorna il nome grezzo del modello. */
export function auditEntityLabel(entityType: string): string {
  const diretta = AUDIT_ENTITY_LABELS[entityType];
  if (diretta) return diretta;
  const canonico = Object.keys(AUDIT_ENTITY_ALIASES).find((k) =>
    AUDIT_ENTITY_ALIASES[k].includes(entityType),
  );
  return canonico ? AUDIT_ENTITY_LABELS[canonico] : entityType;
}

/** Entry di audit per la lettura (UI/API). */
export interface AuditLogData {
  id: string;
  userId: string | null;
  /** Nome dell'autore risolto dalla relazione: resta leggibile anche se l'utente non è più selezionabile nei filtri. */
  userName: string | null;
  /** Canale della richiesta; null sulle righe scritte prima del campo. */
  channel: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface ListAuditQuery {
  entityType?: string;
  entityId?: string;
  action?: string;
  userId?: string;
  /** Testo libero: id entità, chiave azione, nome dell'autore. */
  search?: string;
  /** Intervallo su `createdAt` (estremi inclusi). */
  from?: Date;
  to?: Date;
  page: number;
  pageSize: number;
}

/**
 * Query come arriva al repository. Il service traduce il testo libero nelle
 * azioni/entità la cui *etichetta italiana* lo contiene: chi cerca "fattura"
 * non conosce la chiave `invoice.status_changed`, e senza questa espansione la
 * ricerca funzionerebbe solo per chi sa i nomi tecnici dei modelli.
 */
export interface AuditRepoQuery extends ListAuditQuery {
  searchActions?: string[];
  searchEntityTypes?: string[];
  /** `entityType` espanso con i suoi nomi storici (vedi auditEntityTypeValues). */
  entityTypes?: string[];
}

export interface PaginatedAuditLogs {
  items: AuditLogData[];
  total: number;
  page: number;
  pageSize: number;
}

/** Numeri di sintesi calcolati sugli stessi filtri dell'elenco. */
export interface AuditStats {
  total: number;
  today: number;
  last7Days: number;
  /** Persone distinte che hanno prodotto le entry filtrate (esclude le azioni di sistema). */
  actors: number;
}

/** Input applicativo per registrare una entry di audit. */
export interface AuditInput {
  /** Utente che ha eseguito l'operazione (null per azioni di sistema). */
  userId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  /** Snapshot dell'entità prima dell'operazione (omesso se non rilevante). */
  before?: unknown;
  /** Snapshot dell'entità dopo l'operazione (omesso se non rilevante). */
  after?: unknown;
  /** Canale della richiesta (AuthUser.via): "ui" | "api" | "mcp" | "support". */
  channel?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}
