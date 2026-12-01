import { PERSONAL_COLUMNS, PRIVACY_RULES } from "../exports/export.privacy";
import { USER_REFERENCE_COLUMNS } from "../exports/export.user-refs";

/**
 * Registro delle regole di uscita di un membro (C2): per ogni tabella e colonna che cita un utente,
 * che cosa succede quando lui esce dall'azienda. Solo dati: nessuna cancellazione vera qui.
 *
 * - keep: dato di lavoro dell'azienda, resta e mostra "Ex membro".
 * - erase: appartiene solo a lui, si cancella senza esportazione.
 * - export_erase: privato suo, si esporta a lui e poi si cancella.
 * - null_side: si azzera (o si toglie dall'array) il solo riferimento; la riga resta.
 * - anonymize: la riga resta ma perde i dati personali.
 * - transfer: la colonna passa a un altro membro (`to`).
 *
 * Chiavi: "Tabella" (regola di riga), "Tabella.colonna" (regola di colonna) o "Padre/Figlio" (figlio
 * polimorfo o dipendente che segue la riga cancellata, file compresi). Le colonne NON ereditano mai
 * l'azione della tabella: una colonna "chi ha fatto" e' keep salvo eccezione scritta qui.
 *
 * `where` e' il predicato SQL della riga coinvolta, con $1 = id di chi esce e $2 = id dell'azienda;
 * e' obbligatorio per ogni azione diversa da keep. Per le righe private riusa il predicato di classe A
 * di PRIVACY_RULES (export.privacy.ts) dove esiste, cosi' "privato" vuol dire la stessa cosa
 * nell'esportazione e nell'uscita.
 *
 * Contratto di applicazione (Task 13a): i predicati di figli, email, denaro e cartelle leggono righe che
 * altre voci cancellano o azzerano. Quindi TUTTI gli id si calcolano sullo stato iniziale, prima di
 * qualunque scrittura; poi si scrive nell'ordine di MEMBER_EXIT_APPLY_ORDER (vedi orderedExitRules):
 * transfer e null_side, poi erase ed export_erase dei figli ("Padre/Figlio"), poi dei padri, per
 * ultimo anonymize. Mai rivalutare un where dopo aver scritto.
 */
export type ExitAction = "keep" | "erase" | "export_erase" | "null_side" | "anonymize" | "transfer";
export interface ExitRule {
  action: ExitAction;
  why: string;
  where?: string;
  /** Solo null_side e transfer: la colonna da azzerare o da riassegnare. */
  column?: string;
  /** Solo transfer (e null_side non banale): l'espressione SQL del nuovo valore. */
  to?: string;
}

const KEEP_WHY = "dato di lavoro dell'azienda: resta e mostra Ex membro";
const ORG = `"organizationId" = $2`;

function visibleOf(table: string): string {
  const rule = PRIVACY_RULES.find((r) => r.table === table);
  if (!rule) throw new Error(`PRIVACY_RULES senza ${table}`);
  return rule.visible("$1");
}

/** Le righe che sono solo sue, con il predicato di classe A dell'esportazione. */
const OWN_ROW = (table: string) => `${ORG} AND ${visibleOf(table)}`;

// Note e cartelle: private e non condivise. Una nota pubblica o condivisa dell'autore resta (e' lavoro dell'azienda).
const PRIVATE_NOT_SHARED = `NOT "isPublic" AND cardinality("allowedViewerIds") = 0`;
// Una cartella privata sua esce con tutti i discendenti (anche se pubblici: la visibilita' e' ereditata,
// e senza il padre finirebbero alla radice visibili a tutti); note e file dentro seguono.
const folderTree = (table: string) =>
  `${ORG} AND "id" IN (WITH RECURSIVE d AS (SELECT r."id" FROM "${table}" r WHERE r."organizationId" = $2 AND r."createdById" = $1 AND NOT r."isPublic" AND cardinality(r."allowedViewerIds") = 0` +
  ` UNION SELECT c."id" FROM "${table}" c JOIN d ON c."parentId" = d."id" WHERE c."organizationId" = $2) SELECT "id" FROM d)`;
const NOTE_FOLDER_ERASE = folderTree("NoteFolder");
const FILE_FOLDER_ERASE = folderTree("FileFolder");
// La visibilita' di una nota e' per nota, non per cartella: una nota pubblica o condivisa dentro una cartella che esce resta (Note.folderId null_side).
const NOTE_ERASE = `${ORG} AND "authorId" = $1 AND ${PRIVATE_NOT_SHARED}`;

// Denaro (scelta 11).
const MINE_ACCOUNTS = `SELECT "id" FROM "MoneyAccount" WHERE "ownerUserId" = $1 AND "organizationId" = $2`;
const MINE_INVOICES = `SELECT "id" FROM "PersonalInvoice" WHERE "userId" = $1 AND "organizationId" = $2`;
const side = (col: string) => `("${col}" IS NULL OR "${col}" IN (${MINE_ACCOUNTS}))`;
const MOVEMENT_ERASE =
  `${ORG} AND ${side("fromAccountId")} AND ${side("toAccountId")}` +
  ` AND ("personalInvoiceId" IS NULL OR "personalInvoiceId" IN (${MINE_INVOICES}))` +
  ` AND ("fromAccountId" IS NOT NULL OR "toAccountId" IS NOT NULL OR "personalInvoiceId" IS NOT NULL)` +
  ` AND "clientId" IS NULL AND "projectId" IS NULL AND "invoiceId" IS NULL AND "paymentId" IS NULL AND "expenseId" IS NULL` +
  ` AND NOT EXISTS (SELECT 1 FROM "Expense" e WHERE e."moneyMovementId" = "MoneyMovement"."id")` +
  ` AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."moneyMovementId" = "MoneyMovement"."id")`;

// Email (scelta 12): tutte le sue caselle (anche scollegate), tranne quelle che vede anche un collega con una casella attiva.
const mailMatch = (a: string) =>
  `(lower("Communication"."fromAddress") = lower(${a}."emailAddress") OR strpos(',' || lower(replace(coalesce("Communication"."toAddresses", ''), ' ', '')) || ',', ',' || lower(${a}."emailAddress") || ',') > 0)`;
const COMMUNICATION_ERASE =
  `${ORG} AND kind = 'email' AND "clientId" IS NULL AND "leadId" IS NULL` +
  ` AND EXISTS (SELECT 1 FROM "EmailAccount" a WHERE a."userId" = $1 AND a."organizationId" = "Communication"."organizationId" AND ${mailMatch("a")})` +
  ` AND NOT EXISTS (SELECT 1 FROM "EmailAccount" b WHERE b."userId" <> $1 AND b."deletedAt" IS NULL AND b."organizationId" = "Communication"."organizationId"` +
  ` AND EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = b."userId" AND m."organizationId" = b."organizationId") AND ${mailMatch("b")})`;

// Task e Kanban privati.
// Assegnatario che puo' ricevere il task: membro dell'azienda e utente attivo; altrimenti il task esce.
const assigneeActive = (ref: string) =>
  `EXISTS (SELECT 1 FROM "Membership" mm JOIN "User" uu ON uu."id" = mm."userId" WHERE mm."userId" = ${ref} AND mm."organizationId" = $2 AND uu."isActive")`;
const ASSIGNEE_ACTIVE = assigneeActive('"Task"."assignedToId"');
// Un workspace con task assegnati solo a utenti non attivi esce, come quei task.
const WORKSPACE_ERASE =
  `${ORG} AND "isPrivate" AND "createdById" = $1` +
  ` AND NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."workspaceId" = "KanbanWorkspace"."id" AND t."assignedToId" IS NOT NULL AND t."assignedToId" <> $1 AND ${assigneeActive('t."assignedToId"')})`;
const TASK_ERASE =
  `${ORG} AND (("ownerId" = $1 AND ("assignedToId" IS NULL OR "assignedToId" = $1 OR NOT ${ASSIGNEE_ACTIVE}))` +
  ` OR COALESCE("workspaceId" IN (SELECT "id" FROM "KanbanWorkspace" WHERE ${WORKSPACE_ERASE}), false))`;
const TASK_TRANSFER = `${ORG} AND "ownerId" = $1 AND "assignedToId" IS NOT NULL AND "assignedToId" <> $1 AND ${ASSIGNEE_ACTIVE} AND NOT (${TASK_ERASE})`;

/** Il predicato di riga di ogni tabella che cancella: i figli lo seguono. */
const ROW_WHERE: Record<string, string> = {
  Notification: OWN_ROW("Notification"),
  Activity: OWN_ROW("Activity"),
  ApiToken: OWN_ROW("ApiToken"),
  EmailAccount: OWN_ROW("EmailAccount"),
  Note: NOTE_ERASE,
  NoteFolder: NOTE_FOLDER_ERASE,
  FileFolder: FILE_FOLDER_ERASE,
  Communication: COMMUNICATION_ERASE,
  PersonalClient: OWN_ROW("PersonalClient"),
  PersonalInvoice: OWN_ROW("PersonalInvoice"),
  PersonalTaxPayment: OWN_ROW("PersonalTaxPayment"),
  MoneyAccount: `${ORG} AND "ownerUserId" = $1`,
  MoneyMovement: MOVEMENT_ERASE,
  Task: TASK_ERASE,
  KanbanWorkspace: WORKSPACE_ERASE,
};

const ROW_ACTION: Record<string, ExitAction> = { Notification: "erase", ApiToken: "erase", EmailAccount: "erase" };

const ROW_WHY: Record<string, string> = {
  Notification: "solo le notifiche destinate a lui (userId); quelle in cui e' actorId sono degli altri e restano",
  Activity: "attivita' personali: solo sue",
  ApiToken: "token personale: va revocato e cancellato",
  EmailAccount: "casella personale con le credenziali cifrate: si cancella con tutto",
  Note: "nota sua privata e non condivisa; una nota pubblica o condivisa e' lavoro dell'azienda e resta. Limite noto: allegati e timeline dei commenti della nota (secondo livello) non sono nei figli",
  NoteFolder: "cartella sua privata e non condivisa; una pubblica o condivisa resta. Esce con tutti i discendenti (anche pubblici); le note pubbliche o condivise dentro restano senza cartella",
  FileFolder: "cartella file sua privata e non condivisa; una pubblica o condivisa resta con i file di tutti. Esce con tutti i discendenti (anche pubblici) e i file dentro",
  Communication:
    "email non abbinate (nessun cliente o lead) di una sua casella, anche scollegata; restano quelle che vede anche la casella attiva di un altro membro (casella condivisa)",
  PersonalClient: "finanza personale: solo sua",
  PersonalInvoice: "finanza personale: solo sua",
  PersonalTaxPayment: "finanza personale: solo suo",
  MoneyAccount: "conto personale (ownerUserId = lui)",
  MoneyMovement:
    "solo se entrambi i lati sono suoi conti personali o nulli e nessun collegamento (fattura, incasso, spesa, cliente, progetto): gli altri sono null_side sul lato personale",
  Task: "task privato suo (ownerId) assegnato a nessuno o a lui, o contenuto in un suo workspace privato che esce; se e' assegnato a un altro passa a lui (Task.ownerId)",
  KanbanWorkspace:
    "workspace privato suo senza task assegnati ad altri membri; se ne ha resta (keep su createdById, Ex membro): senza un candidato unico non si riassegna",
};

/** Figli che non seguono un padre per FK semplice: li gestiscono le voci dedicate (denaro, task). */
const SKIP_CHILDREN = new Set([
  "MoneyAccount/MoneyMovement",
  "MoneyAccount/Expense",
  "MoneyAccount/PersonalInvoice",
  "MoneyMovement/Expense",
  "MoneyMovement/Payment",
  "PersonalInvoice/MoneyMovement",
  "KanbanWorkspace/Task",
]);

/** Colonne di proprieta' gia' coperte dalla voce di riga: non sono "chi ha fatto" e non vanno in keep. */
const OWNERSHIP_COLUMNS = new Set([
  "Notification.userId",
  "Activity.ownerId",
  "ApiToken.userId",
  "MoneyAccount.ownerUserId",
  "PersonalClient.userId",
  "PersonalInvoice.userId",
  "PersonalTaxPayment.userId",
]);

function build(): Record<string, ExitRule> {
  const rules: Record<string, ExitRule> = {};

  // 1) Voci di riga e figli. Le classi A e B che cancellano; Expense e Payment sono dell'azienda (keep).
  for (const r of PRIVACY_RULES) {
    const where = ROW_WHERE[r.table];
    if (!where) continue;
    const action = ROW_ACTION[r.table] ?? "export_erase";
    rules[r.table] = { action, why: ROW_WHY[r.table]!, where };
    for (const c of r.children ?? []) {
      const key = `${r.table}/${c.table}`;
      if (SKIP_CHILDREN.has(key)) continue;
      rules[key] = {
        action,
        why: `figlio di ${r.table}: segue la riga cancellata`,
        where: c.link.replaceAll("{hidden}", `SELECT "id" FROM "${r.table}" WHERE ${where}`),
      };
    }
  }
  rules["Note/CollabDoc"] = {
    action: "export_erase",
    why: "il documento collaborativo della nota segue la nota (name = note:<id>)",
    where: `"name" IN (SELECT 'note:' || "id" FROM "Note" WHERE ${NOTE_ERASE})`,
  };
  // KanbanColumn non ha voce propria: segue il workspace. I suoi task sono gia' nel where di Task.

  // 2) Denaro: spese e incassi sono dell'azienda; si azzera solo il lato personale.
  rules.Expense = { action: "keep", why: "spesa dell'azienda (scelta 11): resta; si stacca solo il conto personale (paidFromAccountId)" };
  rules.Payment = { action: "keep", why: "incasso di una fattura emessa (ha sempre un cliente): resta" };
  const movementSide = (column: string, hit: string): ExitRule => ({
    action: "null_side",
    why: "il movimento e' collegato a righe dell'azienda: resta, si azzera il solo lato personale",
    column,
    where: `${ORG} AND ${hit} AND NOT (${MOVEMENT_ERASE})`,
  });
  rules["MoneyMovement.fromAccountId"] = movementSide("fromAccountId", `"fromAccountId" IN (${MINE_ACCOUNTS})`);
  rules["MoneyMovement.toAccountId"] = movementSide("toAccountId", `"toAccountId" IN (${MINE_ACCOUNTS})`);
  rules["MoneyMovement.personalInvoiceId"] = movementSide("personalInvoiceId", `"personalInvoiceId" IN (${MINE_INVOICES})`);
  rules["Expense.paidFromAccountId"] = {
    action: "null_side",
    why: "la spesa e' aziendale: resta, si stacca dal suo conto personale",
    column: "paidFromAccountId",
    where: `${ORG} AND "paidFromAccountId" IN (${MINE_ACCOUNTS})`,
  };

  // 3) Task con assegnatario diverso: il task privato passa all'assegnatario.
  rules["Task.ownerId"] = {
    action: "transfer",
    why: "task privato suo assegnato a un altro membro: resta privato a chi lo usa (ownerId diventa l'assegnatario)",
    column: "ownerId",
    to: `"assignedToId"`,
    where: TASK_TRANSFER,
  };

  // 4) Condivisioni e cartelle di righe altrui che puntano a roba sua.
  for (const t of ["Note", "NoteFolder", "FileFolder"]) {
    rules[`${t}.allowedViewerIds`] = {
      action: "null_side",
      why: "si toglie il suo id dall'array: la riga e' di un altro e resta",
      column: "allowedViewerIds",
      where: `${ORG} AND $1 = ANY("allowedViewerIds")`,
      to: `array_remove("allowedViewerIds", $1)`,
    };
  }
  const dangling = (table: string, column: string, folders: string, folderTable: string, extra = ""): ExitRule => ({
    action: "null_side",
    why: `punta a una sua cartella cancellata (come PRIVACY_FIXUPS): la riga di un altro resta senza cartella`,
    column,
    where: `${ORG} AND "${column}" IN (SELECT "id" FROM "${folderTable}" WHERE ${folders})${extra}`,
  });
  rules["Note.folderId"] = dangling("Note", "folderId", NOTE_FOLDER_ERASE, "NoteFolder", ` AND NOT (${NOTE_ERASE})`);
  rules["Attachment.folderId"] = dangling(
    "Attachment",
    "folderId",
    FILE_FOLDER_ERASE,
    "FileFolder",
    ` AND NOT (${rules["FileFolder/Attachment"]!.where})`,
  );
  rules["NoteFolder.parentId"] = dangling("NoteFolder", "parentId", NOTE_FOLDER_ERASE, "NoteFolder", ` AND NOT (${NOTE_FOLDER_ERASE})`);
  rules["FileFolder.parentId"] = dangling("FileFolder", "parentId", FILE_FOLDER_ERASE, "FileFolder", ` AND NOT (${FILE_FOLDER_ERASE})`);

  // 5) Tutte le altre colonne utente sono lavoro dell'azienda: keep, mai ereditato dalla tabella.
  for (const col of USER_REFERENCE_COLUMNS) {
    if (col in rules || OWNERSHIP_COLUMNS.has(col)) continue;
    rules[col] = { action: "keep", why: KEEP_WHY };
  }
  rules["Invitation.invitedById"] = {
    action: "keep",
    why: "chi ha invitato resta (Ex membro); gli inviti pending creati da lui li revoca il Task 13b",
  };

  // 6) Membership e profilo.
  for (const col of PERSONAL_COLUMNS.Membership) {
    rules[`Membership.${col}`] = {
      action: "export_erase",
      why: "colonna personale o fiscale del membro (PERSONAL_COLUMNS.Membership)",
      where: `"userId" = $1 AND ${ORG}`,
    };
  }
  for (const col of PERSONAL_COLUMNS.UserProfile) {
    rules[`UserProfile.${col}`] = {
      action: "anonymize",
      why: "colonna personale del profilo (PERSONAL_COLUMNS.UserProfile)",
      where: `"userId" = $1`,
    };
  }

  // 7) Account e piattaforma: li tocca eraseUser, non l'uscita da un'azienda.
  const VIA_ERASE_USER = "via eraseUser (cancellazione dell'account), non all'uscita da un'azienda";
  rules.User = { action: "anonymize", why: `la riga resta per i riferimenti: nome, email e credenziali si anonimizzano ${VIA_ERASE_USER}`, where: `"id" = $1` };
  rules.UserProfile = { action: "anonymize", why: `il profilo perde i dati personali ${VIA_ERASE_USER}`, where: `"userId" = $1` };
  rules.Invitation = {
    action: "anonymize",
    why: "inviti accettati da lui (acceptedUserId): la riga resta come storico, email e nome si anonimizzano",
    where: `${ORG} AND "acceptedUserId" = $1`,
  };
  for (const t of ["UserTotp", "TotpRecoveryCode", "PasswordResetToken", "AccountErasureToken"]) {
    rules[t] = { action: "erase", why: `dato dell'account: si cancella ${VIA_ERASE_USER}`, where: `"userId" = $1` };
  }
  rules.LegalAcceptance = { action: "keep", why: "prova di accettazione: resta per obbligo di legge, la stacca eraseUser (detachedAt)" };
  rules.PlatformAdmin = { action: "keep", why: "un amministratore di piattaforma non esce da un'azienda: rifiutato a monte" };
  rules.PendingUserErasure = { action: "keep", why: "coda della cancellazione dell'account, non dell'uscita da un'azienda" };
  rules.AuditLog = {
    action: "keep",
    why: "registro delle azioni dell'azienda: resta e mostra Ex membro; prevalgono le voci Padre/AuditLog delle righe private cancellate",
  };

  // Colonne userId di tabelle che restano o che gestisce altro: decise una per una.
  const USERID_KEEP: Record<string, string> = {
    "AuditLog.userId": "chi ha fatto l'azione: resta e mostra Ex membro",
    "Membership.userId": "la riga del membro la chiude il Task 13a; le colonne personali sono sopra",
    "PlatformAdmin.userId": "un amministratore di piattaforma non esce da un'azienda",
    "LegalAcceptance.userId": "prova di accettazione: la stacca eraseUser",
    "PendingUserErasure.userId": "coda della cancellazione dell'account",
  };
  for (const [k, why] of Object.entries(USERID_KEEP)) rules[k] = { action: "keep", why };

  return rules;
}

export const MEMBER_EXIT_RULES: Record<string, ExitRule> = build();

/** Fasi di scrittura, nell'ordine in cui il Task 13a le applica (gli id sono calcolati prima, sullo stato iniziale). */
export const MEMBER_EXIT_APPLY_ORDER = ["rewrite", "children", "parents", "anonymize"] as const;
export type ExitPhase = (typeof MEMBER_EXIT_APPLY_ORDER)[number];

/** Le righe cancellate per ultime tra i padri: le leggono i predicati di altre voci. */
const LAST_PARENTS = ["NoteFolder", "FileFolder", "EmailAccount", "MoneyAccount", "PersonalInvoice"];

export function exitPhase(key: string, rule: ExitRule): ExitPhase | null {
  if (rule.action === "keep") return null;
  if (rule.action === "transfer" || rule.action === "null_side") return "rewrite";
  if (rule.action === "anonymize") return "anonymize";
  return key.includes("/") ? "children" : "parents";
}

/** Le voci non keep nell'ordine di applicazione: transfer e null_side, figli, padri (cartelle, caselle e conti per ultimi), anonymize. */
export function orderedExitRules(rules: Record<string, ExitRule> = MEMBER_EXIT_RULES): Array<[string, ExitRule]> {
  const rank = (k: string, r: ExitRule) => {
    const phase = exitPhase(k, r)!;
    return MEMBER_EXIT_APPLY_ORDER.indexOf(phase) * 10 + (phase === "parents" && LAST_PARENTS.includes(k) ? 1 : 0);
  };
  return Object.entries(rules)
    .filter(([, r]) => r.action !== "keep")
    .sort(([ka, a], [kb, b]) => rank(ka, a) - rank(kb, b));
}
