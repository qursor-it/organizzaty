import pg from "pg";
import { copyOrganizationRows, type ScratchDatabase } from "./export.scratch";
import { foreignKeys, publicTables, TABLE_CLASSES, type TablePlan } from "./export.tables";

/**
 * Dati privati degli altri membri: cosa NON entra nell'archivio dell'azienda.
 *
 * La regola (scelta 11 del piano B2) e' applicata **a monte**: ogni voce di
 * `PRIVACY_RULES` produce un predicato SQL che `copyOrganizationRows` mette in
 * `AND` al `WHERE` del `COPY`, quindi le righe private di altri non passano
 * nemmeno dal database temporaneo. Restano: cio' che e' dell'azienda o
 * pubblico, i privati dell'esportatore e i privati condivisi con lui
 * (`allowedViewerIds`). Le regole vere stanno nei file citati in ogni voce
 * (non solo nello schema); dove il codice e' piu' largo dello schema si segue
 * il codice.
 *
 * Chiusura sui figli: una riga filtrata con figli che hanno una FK farebbe
 * fallire il commit della copia, e un figlio senza FK (allegati, commenti,
 * audit, ...) porterebbe il contenuto privato nel temporaneo. Per
 * questo ogni voce elenca i `children` che seguono il padre; il predicato di un
 * figlio e' l'AND di tutti i legami con i padri nascosti.
 */

export type PrivacyChild = {
  table: string;
  /**
   * Predicato SQL (sulle colonne del figlio) vero quando la riga segue un padre
   * nascosto. `{hidden}` e' sostituito con `SELECT "id" FROM "<padre>" WHERE
   * <non resta>`.
   */
  link: string;
};

export type PrivacyRule = {
  table: string;
  class: "A" | "B";
  /** Predicato SQL di cio' che RESTA (`exporter` e' l'id dell'esportatore, gia' passato da `escapeLiteral`). */
  visible: (exporter: string) => string;
  children?: PrivacyChild[];
  why: string;
};

/** Le tabelle polimorfiche (`entityType` + `entityId`, senza FK) che portano contenuto di un'entita'. */
const POLYMORPHIC = ["Attachment", "AuditLog", "Comment", "TimelineEvent", "TagAssignment"] as const;

/**
 * `entityType` e' scritto in modi diversi dal codice ("note" nei commenti e
 * negli allegati, "Note" nell'audit): si confronta senza maiuscole e senza
 * separatori.
 */
function polymorphic(types: string[], tables: readonly string[] = POLYMORPHIC): PrivacyChild[] {
  const list = types.map((t) => pg.escapeLiteral(t)).join(", ");
  return tables.map((table) => ({
    table,
    link: `lower(regexp_replace("entityType", '[_ -]', '', 'g')) IN (${list}) AND "entityId" IN ({hidden})`,
  }));
}

/** Visibilita' ereditata dagli antenati: la cartella resta se tutta la catena fino alla radice e' visibile all'esportatore. */
function inheritedFolderVisible(table: "NoteFolder" | "FileFolder") {
  return (x: string) =>
    `NOT EXISTS (WITH RECURSIVE up AS (SELECT f.id, f."parentId", f."isPublic", f."createdById", f."allowedViewerIds" FROM "${table}" f WHERE f.id = "${table}".id UNION SELECT p.id, p."parentId", p."isPublic", p."createdById", p."allowedViewerIds" FROM "${table}" p JOIN up ON p.id = up."parentId") SELECT 1 FROM up WHERE NOT (up."isPublic" OR up."createdById" = ${x} OR ${x} = ANY(up."allowedViewerIds")))`;
}

const ALWAYS = () => "TRUE";
const OWN_USER = (x: string) => `"userId" = ${x}`;

export const PRIVACY_RULES: ReadonlyArray<PrivacyRule> = [
  {
    table: "Note",
    class: "A",
    visible: (x) => `("isPublic" OR "authorId" = ${x} OR ${x} = ANY("allowedViewerIds"))`,
    children: [
      { table: "NoteTask", link: `"noteId" IN ({hidden})` },
      ...polymorphic(["note"]),
    ],
    why: "Privacy vera, nessun bypass nemmeno per owner e admin: src/modules/notes/note.permissions.ts canViewNote (righe 30-38). I figli seguono la nota: attachment.service.ts riga 545 filtra gli allegati per le note visibili, e before/after dell'audit portano il contenuto.",
  },
  {
    table: "NoteFolder",
    class: "A",
    visible: inheritedFolderVisible("NoteFolder"),
    children: polymorphic(["notefolder"], ["AuditLog"]),
    why: "Visibilita' ereditata dagli antenati, nessun bypass (solo l'eliminazione ha `manage`): src/modules/note-folders/note-folder.permissions.ts righe 38-50, note-folder.service.ts listNoteFolders. Una nota visibile in una cartella nascosta resta, con folderId azzerato nel temporaneo (PRIVACY_FIXUPS).",
  },
  {
    table: "FileFolder",
    class: "A",
    visible: inheritedFolderVisible("FileFolder"),
    children: [
      { table: "Attachment", link: `"entityType" IS NULL AND "folderId" IN ({hidden})` },
      ...polymorphic(["filefolder"], ["AuditLog"]),
    ],
    why: "Come NoteFolder, ma le cartelle file nascono pubbliche: src/modules/file-folders/file-folder.permissions.ts righe 38-50 (`manage` solo per eliminare, quindi nessun bypass in lettura). I caricamenti diretti in una cartella nascosta escono con lei.",
  },
  {
    table: "PersonalClient",
    class: "A",
    visible: OWN_USER,
    children: [
      { table: "PersonalInvoice", link: `"personalClientId" IN ({hidden})` },
      ...polymorphic(["personalclient"], ["AuditLog"]),
    ],
    why: "Finanza personale: solo il proprietario, nessun bypass owner/admin/manage: src/modules/personal-finance/personal-finance.permissions.ts ownsPersonalRecord (righe 17-22).",
  },
  {
    table: "PersonalInvoice",
    class: "A",
    visible: OWN_USER,
    children: [
      { table: "MoneyMovement", link: `"personalInvoiceId" IN ({hidden})` },
      ...polymorphic(["personalinvoice"], ["AuditLog"]),
    ],
    why: "Come PersonalClient (ownsPersonalRecord). L'incasso di una fattura personale e' un MoneyMovement con personalInvoiceId: segue la fattura.",
  },
  {
    table: "PersonalTaxPayment",
    class: "A",
    visible: OWN_USER,
    children: polymorphic(["personaltaxpayment"], ["AuditLog"]),
    why: "Come PersonalClient (ownsPersonalRecord).",
  },
  {
    table: "MoneyAccount",
    class: "A",
    visible: (x) => `("ownerUserId" IS NULL OR "ownerUserId" = ${x})`,
    children: [
      { table: "MoneyMovement", link: `"fromAccountId" IN ({hidden}) OR "toAccountId" IN ({hidden})` },
      { table: "Expense", link: `"paidFromAccountId" IN ({hidden})` },
      { table: "PersonalInvoice", link: `"toAccountId" IN ({hidden})` },
      ...polymorphic(["moneyaccount"], ["AuditLog"]),
    ],
    why: "Un conto con ownerUserId e' personale: il modulo soldi mostra solo quelli aziendali (src/modules/money/money.repository.ts findAccountById righe 53-66, listAccountsWithBalances) e personal-finance.permissions.ts canPickPersonalAccount (righe 49-54) lo riserva a chi lo possiede. I collegamenti ai conti sono fromAccountId/toAccountId (MoneyMovement), paidFromAccountId (Expense), toAccountId (PersonalInvoice).",
  },
  {
    table: "MoneyMovement",
    class: "A",
    visible: ALWAYS,
    children: [
      { table: "Expense", link: `"moneyMovementId" IN ({hidden})` },
      { table: "Payment", link: `"moneyMovementId" IN ({hidden})` },
      ...polymorphic(["moneymovement"], ["AuditLog"]),
    ],
    why: "Non ha un criterio proprio: esce quando esce un conto o una fattura personale (vedi MoneyAccount e PersonalInvoice). Spese e incassi che puntano a un movimento escluso escono con lui (Expense.moneyMovementId, Payment.moneyMovementId).",
  },
  {
    table: "Expense",
    class: "A",
    visible: ALWAYS,
    children: polymorphic(["expense"], ["AuditLog"]),
    why: "Esce se pagata da un conto personale altrui o collegata a un movimento escluso (vedi MoneyAccount e MoneyMovement); l'audit segue.",
  },
  {
    table: "Payment",
    class: "A",
    visible: ALWAYS,
    children: polymorphic(["payment"], ["AuditLog"]),
    why: "Esce se l'incasso e' collegato a un movimento escluso (Payment.moneyMovementId); l'audit segue.",
  },
  {
    table: "KanbanWorkspace",
    class: "B",
    visible: (x) => `(NOT "isPrivate" OR "createdById" = ${x})`,
    children: [
      { table: "KanbanColumn", link: `"workspaceId" IN ({hidden})` },
      { table: "Task", link: `"workspaceId" IN ({hidden})` },
      ...polymorphic(["kanbanworkspace", "workspace"], ["AuditLog"]),
    ],
    why: "Privato per l'agente: src/lib/access-control/core.ts canAccessItem (righe 100-130) e workspace.permissions.ts. Nell'app chi ha `manage` lo vede, ma l'utente ha deciso che l'archivio esclude anche i workspace privati degli altri (il job agisce come un account macchina, che non eredita il bypass).",
  },
  {
    table: "KanbanColumn",
    class: "B",
    visible: ALWAYS,
    children: [{ table: "Task", link: `"columnId" IN ({hidden})` }],
    why: "Esce con il suo workspace privato; un task che punta a una colonna esclusa esce con lei.",
  },
  {
    table: "Task",
    class: "B",
    visible: (x) => `("ownerId" IS NULL OR "ownerId" = ${x})`,
    children: [
      { table: "Subtask", link: `"taskId" IN ({hidden})` },
      { table: "TaskTimeEntry", link: `"taskId" IN ({hidden})` },
      { table: "NoteTask", link: `"taskId" IN ({hidden})` },
      ...polymorphic(["task"]),
    ],
    why: "ownerId valorizzato = task privato (kanban personale): src/modules/tasks/task.permissions.ts righe 24-45 e task.repository.ts righe 502-506. Classe B: `manage` lo vede nell'app ma non un agente (core.ts canAccessItem); l'archivio esclude i task privati degli altri. Un task con ownerId e' privato anche se assegnato ad altri: si segue ownerId, non assignedToId (dato di lavoro).",
  },
  {
    table: "Notification",
    class: "A",
    visible: OWN_USER,
    why: "Solo il destinatario (userId): src/modules/notifications/.",
  },
  {
    table: "Activity",
    class: "A",
    visible: (x) => `"ownerId" = ${x}`,
    why: "Attivita' personali: solo il proprietario, nessun bypass owner/admin: src/modules/activities/activity.permissions.ts canAccessActivity, e ogni query del repository filtra per ownerId.",
  },
  {
    table: "EmailAccount",
    class: "A",
    visible: OWN_USER,
    children: polymorphic(["emailaccount"], ["AuditLog"]),
    why: "Casella di posta personale: solo chi l'ha collegata (userId, src/modules/email-accounts/).",
  },
  {
    table: "Communication",
    class: "A",
    visible: (x) =>
      `(kind <> 'email' OR "clientId" IS NOT NULL OR "leadId" IS NOT NULL OR EXISTS (SELECT 1 FROM "EmailAccount" a WHERE a."userId" = ${x} AND a."deletedAt" IS NULL AND a."organizationId" = "Communication"."organizationId" AND (lower("Communication"."fromAddress") = lower(a."emailAddress") OR strpos(',' || lower(replace(coalesce("Communication"."toAddresses", ''), ' ', '')) || ',', ',' || lower(a."emailAddress") || ',') > 0)))`,
    children: polymorphic(["communication"]),
    why: "La sync IMAP salva ogni messaggio della casella personale in Communication (email-account.service.ts righe 935-947, corpo fino a 50.000 caratteri). Un'email senza cliente ne' lead si vede solo dalla casella attiva (non scollegata, della stessa azienda) di chi ha l'account: listEmailInbox e getEmailDetail (righe 487-580) filtrano per gli indirizzi dei propri account (communication.repository.ts emailWhere, righe 253-286). Quelle abbinate a un cliente o a un lead le vede chi vede l'anagrafica (listForClient, listForLead): dato di lavoro, restano. Nessun bypass per owner e admin: classe A. I figli seguono l'email (allegati, commenti, audit, timeline).",
  },
  {
    table: "ApiToken",
    class: "A",
    visible: OWN_USER,
    children: polymorphic(["apitoken"], ["AuditLog"]),
    why: "Token personale: solo il proprietario (userId, src/modules/api-tokens/).",
  },
];

/**
 * Tabelle con una colonna di appartenenza (`isPublic`, `isPrivate`,
 * `allowedViewerIds`, `ownerId`, `ownerUserId`, `userId`, `authorId`) che NON
 * sono private, con il perche'. Una tabella con quelle colonne che non e' qui,
 * ne' in `PRIVACY_RULES`, ne' tra i figli, fa fallire `assertPrivacyCovered`.
 */
export const PRIVACY_NOT_PRIVATE: Record<string, string> = {
  CalendarEventParticipant: "userId e' un partecipante a un evento dell'azienda: dato di lavoro condiviso con gli altri partecipanti",
  CallProposalVote: "userId e' il voto su una proposta di call dell'azienda: dato di lavoro",
  InterviewRating:
    "userId e' la valutazione di un colloquio dell'azienda: chi vede i colloqui la legge (dopo aver votato), dato di lavoro",
  Membership:
    "le righe dei membri restano (servono all'organigramma); le colonne fiscali e personali si azzerano (PERSONAL_COLUMNS, task 4)",
  UserProfile:
    "il profilo resta per i membri; firma e collegamenti personali degli altri si azzerano (PERSONAL_COLUMNS, task 4)",
};

/**
 * Colonne personali che il task 4 azzera sulle righe degli ALTRI membri (non si
 * escludono righe: Membership e UserProfile restano). La regola 4 del piano.
 */
export const PERSONAL_COLUMNS = {
  Membership: [
    "vatNumber",
    "taxCode",
    "taxRegime",
    "contributoPrevidenzialeRate",
    "personalTaxRate",
    "companyTaxRate",
    "personalMainAccountId",
    "personalTaxAccountId",
    "companyMainAccountId",
    "companyTaxAccountId",
    "defaultMoneyAccountId",
    "email",
    "phone",
    "website",
    "pec",
    "sdi",
    "addressLine1",
    "addressLine2",
    "city",
    "postalCode",
    "province",
    "country",
    "iban",
    "bankName",
    "logoUrl",
  ],
  UserProfile: ["signatureUrl", "signatureStorageKey", "signatureMimeType", "discordUserId", "googleCalendarEmail"],
} as const;

/**
 * Le colonne di Membership e UserProfile che restano (dati di lavoro), con il
 * perche'. Ogni colonna delle due tabelle e' in PERSONAL_COLUMNS o qui:
 * `assertPersonalColumnsClassified` fallisce su una colonna nuova.
 * `User.email` e `User.name` restano per la scelta 10 (organigramma).
 */
export const WORK_COLUMNS: Record<keyof typeof PERSONAL_COLUMNS, Record<string, string>> = {
  Membership: {
    id: "chiave della riga",
    organizationId: "appartenenza all'azienda",
    userId: "chi e' il membro (resta, serve all'organigramma)",
    role: "ruolo nell'azienda: dato di lavoro",
    invoicePrefix: "numerazione delle fatture emesse dall'azienda: contatore di lavoro",
    invoiceCurrentYear: "numerazione delle fatture: contatore di lavoro",
    invoiceNextSequence: "numerazione delle fatture: contatore di lavoro",
    createdAt: "metadato della riga",
    updatedAt: "metadato della riga",
  },
  UserProfile: {
    id: "chiave della riga",
    userId: "chi e' il membro",
    firstName: "nome per l'organigramma, come User.name (scelta 10)",
    lastName: "cognome per l'organigramma, come User.name (scelta 10)",
    displayName: "nome mostrato nell'app: dato di lavoro",
    preferredTheme: "preferenza di interfaccia, non personale in senso fiscale",
    defaultDashboard: "preferenza di interfaccia",
    createdAt: "metadato della riga",
    updatedAt: "metadato della riga",
  },
};

/** Fallisce se una colonna di Membership o UserProfile non e' ne' personale ne' di lavoro, o se un registro cita una colonna che non esiste. */
export async function assertPersonalColumnsClassified(client: pg.Client): Promise<void> {
  const problems: string[] = [];
  for (const table of Object.keys(PERSONAL_COLUMNS) as (keyof typeof PERSONAL_COLUMNS)[]) {
    const { rows } = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
      [table],
    );
    const live = new Set(rows.map((r) => r.column_name));
    const personal = new Set<string>(PERSONAL_COLUMNS[table]);
    const work = new Set(Object.keys(WORK_COLUMNS[table]));
    for (const c of live) if (!personal.has(c) && !work.has(c)) problems.push(`${table}.${c}: non classificata (personale o di lavoro?)`);
    for (const c of [...personal, ...work]) if (!live.has(c)) problems.push(`${table}.${c}: e' nel registro ma non esiste`);
    for (const c of personal) if (work.has(c)) problems.push(`${table}.${c}: e' sia personale sia di lavoro`);
  }
  if (problems.length > 0) throw new Error(`Colonne personali non classificate:\n- ${problems.join("\n- ")}`);
}

/**
 * Tabelle private senza colonne marcatore (la privacy dipende da un'altra
 * colonna o da un'altra tabella): la guardia non puo' accorgersene da sola,
 * quindi devono avere una regola.
 */
const REQUIRED_RULE_TABLES = ["Communication"];

/** Colonne che, su una tabella, indicano un possibile dato privato. */
const MARKER_COLUMNS = ["isPublic", "isPrivate", "allowedViewerIds", "ownerId", "ownerUserId", "userId", "authorId"];

/**
 * Correzioni da eseguire sul temporaneo dopo la copia: cio' che resta ma
 * punta a una riga esclusa e che non puo' essere escluso a sua volta.
 */
export const PRIVACY_FIXUPS: ReadonlyArray<string> = [
  // Una nota visibile in una cartella nascosta resta, senza cartella.
  `UPDATE "Note" SET "folderId" = NULL WHERE "folderId" IS NOT NULL AND "folderId" NOT IN (SELECT "id" FROM "NoteFolder")`,
  // Un allegato visibile (di un'entita' che resta) in una cartella file esclusa resta, senza cartella.
  `UPDATE "Attachment" SET "folderId" = NULL WHERE "folderId" IS NOT NULL AND "folderId" NOT IN (SELECT "id" FROM "FileFolder")`,
];

/**
 * Tabella -> predicato SQL di cio' che resta, da passare a `rowFilters`. Solo
 * i predicati costruiti qui entrano nel `WHERE`: ogni valore esterno passa da
 * `escapeLiteral`.
 */
export function buildPrivacyFilters(
  exporterId: string,
  rules: ReadonlyArray<PrivacyRule> = PRIVACY_RULES,
): Record<string, string> {
  const x = pg.escapeLiteral(exporterId);
  const byTable = new Map(rules.map((r) => [r.table, r]));
  const parentsOf = new Map<string, { parent: PrivacyRule; link: string }[]>();
  for (const parent of rules) {
    for (const child of parent.children ?? []) {
      const list = parentsOf.get(child.table) ?? [];
      list.push({ parent, link: child.link });
      parentsOf.set(child.table, list);
    }
  }

  const memo = new Map<string, string>();
  const stack: string[] = [];
  const kept = (table: string): string => {
    const known = memo.get(table);
    if (known) return known;
    if (stack.includes(table)) throw new Error(`Ciclo nelle regole della privacy: ${[...stack, table].join(" > ")}`);
    stack.push(table);
    const parts: string[] = [];
    const own = byTable.get(table);
    if (own) parts.push(`COALESCE((${own.visible(x)}), false)`);
    for (const { parent, link } of parentsOf.get(table) ?? []) {
      const hidden = `SELECT "id" FROM "${parent.table}" WHERE NOT (${kept(parent.table)})`;
      parts.push(`NOT COALESCE((${link.replaceAll("{hidden}", hidden)}), false)`);
    }
    stack.pop();
    const sql = parts.length > 0 ? parts.join(" AND ") : "TRUE";
    memo.set(table, sql);
    return sql;
  };

  const tables = new Set<string>([...byTable.keys(), ...parentsOf.keys()]);
  const filters: Record<string, string> = {};
  for (const t of tables) filters[t] = kept(t);
  return filters;
}

/**
 * Fallisce se lo schema ha una colonna di appartenenza su una tabella che la
 * privacy non conosce, o se un figlio (per FK o dichiarato) di una tabella
 * filtrata non ha il suo filtro. Si lancia dai test e prima di ogni copia.
 */
export async function assertPrivacyCovered(
  client: pg.Client,
  rules: ReadonlyArray<PrivacyRule> = PRIVACY_RULES,
): Promise<void> {
  const problems: string[] = [];
  const filters = buildPrivacyFilters("x", rules);
  const known = new Set<string>([...rules.map((r) => r.table), ...Object.keys(filters), ...Object.keys(PRIVACY_NOT_PRIVATE)]);
  const tables = new Set(await publicTables(client));

  for (const r of rules) {
    if (!r.why.trim()) problems.push(`${r.table}: motivo (why) vuoto`);
    if (!tables.has(r.table)) problems.push(`${r.table}: e' nel registro ma non esiste in public`);
    for (const c of r.children ?? []) {
      if (!tables.has(c.table)) problems.push(`${r.table}: il figlio ${c.table} non esiste in public`);
    }
  }
  for (const t of Object.keys(PRIVACY_NOT_PRIVATE)) {
    if (!tables.has(t)) problems.push(`${t}: e' in PRIVACY_NOT_PRIVATE ma non esiste in public`);
  }

  for (const t of REQUIRED_RULE_TABLES) {
    if (!rules.some((r) => r.table === t)) problems.push(`${t}: tabella privata senza colonne marcatore, serve una regola in PRIVACY_RULES`);
  }

  // 1) Colonne di appartenenza su una tabella sconosciuta.
  const { rows } = await client.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = ANY($1::text[]) ORDER BY table_name, column_name`,
    [MARKER_COLUMNS],
  );
  for (const { table_name, column_name } of rows) {
    if (TABLE_CLASSES[table_name]?.kind === "excluded") continue;
    if (!known.has(table_name)) {
      problems.push(
        `${table_name}.${column_name}: colonna di appartenenza su una tabella che non e' ne' in PRIVACY_RULES ne' in PRIVACY_NOT_PRIVATE`,
      );
    }
  }

  // 2) Figli per FK di una tabella filtrata: devono avere il loro filtro.
  const filteredParents = new Set(rules.map((r) => r.table));
  for (const { child, parent } of await foreignKeys(client)) {
    if (!filteredParents.has(parent) || child === parent) continue;
    if (TABLE_CLASSES[child]?.kind === "excluded") continue;
    if (!(child in filters)) {
      problems.push(`${child}: ha una chiave esterna verso ${parent} (filtrata) ma nessun filtro: la copia fallirebbe al commit`);
    }
  }

  if (problems.length > 0) throw new Error(`Privacy dell'esportazione non coperta:\n- ${problems.join("\n- ")}`);
}

export type ExclusionSummary = {
  /** Righe escluse per tabella (mai i contenuti). */
  byTable: Record<string, number>;
  /** Classe A: privacy vera. Classe B: privati per l'agente (escluse dalla A, senza doppio conteggio). */
  byClass: { A: number; B: number };
  total: number;
};

/**
 * `ExportJob.exclusions` e testo della notifica: `sourceTotals - copied` per
 * tabella, con la quota della classe A calcolata a parte (`excludedByA`: righe
 * che le sole regole A avrebbero escluso). Il resto e' classe B.
 */
export function summarizeExclusions(opts: {
  copied: Record<string, number>;
  sourceTotals: Record<string, number>;
  excludedByA: Record<string, number>;
}): ExclusionSummary {
  const byTable: Record<string, number> = {};
  let total = 0;
  let a = 0;
  for (const [table, source] of Object.entries(opts.sourceTotals)) {
    const excluded = source - (opts.copied[table] ?? 0);
    if (excluded <= 0) continue;
    byTable[table] = excluded;
    total += excluded;
    a += Math.min(excluded, opts.excludedByA[table] ?? 0);
  }
  return { byTable, byClass: { A: a, B: total - a }, total };
}

/** Frase della notifica: conteggi, mai contenuti. */
export function exclusionMessage(summary: ExclusionSummary): string | null {
  if (summary.total === 0) return null;
  return `Non sono inclusi ${summary.total} elementi privati di altri membri (${summary.byClass.A} riservati alla persona, ${summary.byClass.B} privati dell'area di lavoro).`;
}

/**
 * La copia con la privacy: filtri a monte, correzioni dei riferimenti e
 * conteggio delle esclusioni per classe. E' la funzione che usa il job.
 */
export async function copyOrganizationWithPrivacy(opts: {
  appUrl: string;
  scratch: ScratchDatabase;
  organizationId: string;
  plan: TablePlan[];
  exporterId: string;
}): Promise<{
  copied: Record<string, number>;
  sourceTotals: Record<string, number>;
  exclusions: ExclusionSummary;
  formerMemberAuditEntries: number;
}> {
  const { copied, sourceTotals, excludedBy, formerMemberAuditEntries } = await copyOrganizationRows({
    appUrl: opts.appUrl,
    scratch: opts.scratch,
    organizationId: opts.organizationId,
    plan: opts.plan,
    rowFilters: buildPrivacyFilters(opts.exporterId),
    fixups: PRIVACY_FIXUPS,
    countFilterSets: {
      A: buildPrivacyFilters(
        opts.exporterId,
        PRIVACY_RULES.filter((r) => r.class === "A"),
      ),
    },
  });
  return {
    copied,
    sourceTotals,
    exclusions: summarizeExclusions({ copied, sourceTotals, excludedByA: excludedBy.A }),
    formerMemberAuditEntries,
  };
}
