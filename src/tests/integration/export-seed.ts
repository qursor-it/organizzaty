import type { Client } from "pg";
import type { TablePlan } from "@/modules/exports/export.tables";
import { newCuid } from "./cuid";

/**
 * Dati sintetici per i test dell'esportazione: due aziende con una riga
 * coerente (chiavi esterne comprese) in ogni tabella, tre utenti (uno per
 * azienda e uno con membership in entrambe). Si inserisce con un client sul
 * proprietario (`DATABASE_URL`); le FK sono vere, quindi la copia nel
 * database temporaneo e' verificata dai vincoli veri.
 */
type Column = { column_name: string; data_type: string; udt_name: string };
type Row = Map<string, unknown>;

export type SeedResult = {
  /** Prefisso comune degli id delle righe "a parola" (le aziende e gli utenti sono cuid veri). */
  prefix: string;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  userShared: string;
  /** Tabelle con `organizationId` per le quali sono state inserite righe. */
  tables: string[];
  /** Utenti in piu' creati da `seedPrivacyFixtures`, da togliere in pulizia. */
  extraUsers: string[];
};

const tag = () => `zexp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function sample(client: Client, c: Column, rowId: string): Promise<unknown> {
  switch (c.data_type) {
    case "text":
    case "character varying":
      return `${rowId}-${c.column_name}`;
    case "integer":
    case "bigint":
    case "smallint":
    case "numeric":
    case "double precision":
    case "real":
      return 0;
    case "boolean":
      return false;
    case "timestamp without time zone":
    case "timestamp with time zone":
    case "date":
      return new Date();
    case "jsonb":
    case "json":
      return "{}";
    case "bytea":
      return Buffer.from([0]);
    case "ARRAY":
      return "{}";
    case "USER-DEFINED": {
      const { rows } = await client.query<{ enumlabel: string }>(
        `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = $1 ORDER BY e.enumsortorder LIMIT 1`,
        [c.udt_name],
      );
      return rows[0].enumlabel;
    }
    default:
      throw new Error(`Tipo non gestito nei dati di prova: ${c.data_type} (${c.column_name})`);
  }
}

export async function seedExportFixtures(client: Client, plan: TablePlan[]): Promise<SeedResult> {
  const prefix = tag();
  const inserted = new Map<string, Row>(); // `${tabella}:${chiave}` -> valori
  const idCol = (table: string) => (table === "CollabDoc" ? "name" : "id");

  const { rows: fks } = await client.query<{ child: string; col: string; parent: string; refcol: string }>(
    `SELECT cl.relname AS child, ca.attname AS col, pl.relname AS parent, pa.attname AS refcol
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_class pl ON pl.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       JOIN pg_attribute ca ON ca.attrelid = c.conrelid AND ca.attnum = c.conkey[1]
       JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
      WHERE c.contype = 'f' AND n.nspname = 'public' AND array_length(c.conkey, 1) = 1`,
  );

  /** Inserisce una riga con i soli valori obbligatori; `fkValue` risolve le colonne con chiave esterna. */
  async function insert(
    table: string,
    rowId: string,
    organizationId: string | null,
    overrides: Record<string, unknown>,
    fkValue: (parent: string, refcol: string) => unknown,
  ): Promise<Row> {
    const { rows: columns } = await client.query<Column>(
      `SELECT column_name, data_type, udt_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL`,
      [table],
    );
    const values: Row = new Map();
    if (organizationId) values.set("organizationId", organizationId);
    if (columns.some((c) => c.column_name === idCol(table))) values.set(idCol(table), rowId);
    for (const [k, v] of Object.entries(overrides)) values.set(k, v);
    for (const c of columns) {
      if (values.has(c.column_name)) continue;
      const fk = fks.find((f) => f.child === table && f.col === c.column_name);
      values.set(c.column_name, fk ? fkValue(fk.parent, fk.refcol) : await sample(client, c, rowId));
    }
    const names = [...values.keys()].map((n) => `"${n}"`).join(", ");
    const params = [...values.keys()].map((_, i) => `$${i + 1}`).join(", ");
    await client.query(`INSERT INTO "${table}" (${names}) VALUES (${params})`, [...values.values()]);
    return values;
  }

  // Aziende e utenti con id cuid, come in produzione: il modo `substring` della riscrittura e' quello che gira.
  const orgIds = { a: newCuid(), b: newCuid() };
  const users = { a: newCuid(), b: newCuid(), shared: newCuid() };
  const orgOf = (parent: string, refcol: string, org: "a" | "b") => {
    if (parent === "Organization") return orgIds[org];
    if (parent === "User") return users[org];
    const row = inserted.get(`${parent}:${org}`);
    if (!row) throw new Error(`Riga padre mancante: ${parent} (${org})`);
    return row.get(refcol);
  };

  const tables: string[] = [];
  for (const { table } of plan) {
    if (table === "Organization") {
      for (const o of ["a", "b"] as const) await insert(table, orgIds[o], null, {}, () => null);
    } else if (table === "User") {
      for (const id of Object.values(users)) await insert(table, id, null, {}, () => null);
    } else if (table === "UserProfile") {
      for (const [k, id] of Object.entries(users)) await insert(table, `${prefix}-prof-${k}`, null, { userId: id }, () => null);
    } else {
      tables.push(table);
      for (const o of ["a", "b"] as const) {
        const row = await insert(table, `${prefix}-${table}-${o}`, orgIds[o], {}, (p, r) => orgOf(p, r, o));
        inserted.set(`${table}:${o}`, row);
      }
    }
  }

  // Un utente con membership in entrambe le aziende, e una riga cancellata (soft delete) in B.
  for (const o of ["a", "b"] as const) {
    await insert("Membership", `${prefix}-Membership-shared-${o}`, orgIds[o], { userId: users.shared }, (p, r) =>
      orgOf(p, r, o),
    );
  }
  const task = inserted.get("Task:b");
  if (task) {
    await insert("Task", `${prefix}-Task-b-del`, orgIds.b, { deletedAt: new Date() }, (p, r) => orgOf(p, r, "b"));
  }

  return { prefix, orgA: orgIds.a, orgB: orgIds.b, userA: users.a, userB: users.b, userShared: users.shared, tables, extraUsers: [] };
}

/** Toglie tutto cio' che `seedExportFixtures` ha inserito (FK sospese: e' solo pulizia). */
export async function cleanExportFixtures(client: Client, seed: SeedResult | null, plan: TablePlan[]): Promise<void> {
  if (!seed) return;
  const orgs = [seed.orgA, seed.orgB];
  const users = [seed.userA, seed.userB, seed.userShared, ...seed.extraUsers];
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL session_replication_role = replica");
    for (const { table } of plan) {
      if (table === "Organization") await client.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [orgs]);
      else if (table === "User") await client.query(`DELETE FROM "User" WHERE id = ANY($1)`, [users]);
      else if (table === "UserProfile") await client.query(`DELETE FROM "UserProfile" WHERE "userId" = ANY($1)`, [users]);
      else await client.query(`DELETE FROM "${table}" WHERE "organizationId" = ANY($1)`, [orgs]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/** Id delle righe create da `seedPrivacyFixtures` (azienda B). */
export type PrivacyFixtures = {
  org: string;
  /** Owner dell'azienda (l'esportatore), e due membri. */
  O: string;
  M1: string;
  M2: string;
  /** Testo che compare solo nei dati privati di M1: non deve restare in nessuna colonna del temporaneo. */
  secret: string;
  keyNoteM1: string;
  keyFileM1: string;
  ids: Record<string, string>;
};

/**
 * Scenario della privacy nell'azienda B: un owner O e due membri M1, M2 con
 * dati privati di ogni classe (note e cartelle, finanza personale, conti,
 * task e workspace privati, notifiche, caselle, token). Estende il seed
 * generico: va chiamato dopo `seedExportFixtures`. Ogni riga ha le FK vere
 * (NoteTask -> Note, TagAssignment -> Tag), cosi' un filtro non chiuso sui
 * figli fa fallire la copia.
 */
export async function seedPrivacyFixtures(client: Client, seed: SeedResult): Promise<PrivacyFixtures> {
  const org = seed.orgB;
  const prefix = seed.prefix;
  const secret = `SEGRETO-DI-M1-${prefix}`;
  const id = (name: string) => `${prefix}-p-${name}`;
  const ids: Record<string, string> = {};

  async function put(table: string, name: string, values: Record<string, unknown>): Promise<string> {
    const idColumn = table === "CollabDoc" ? "name" : "id";
    const rowId = (values[idColumn] as string | undefined) ?? id(name);
    ids[name] = rowId;
    const { rows: columns } = await client.query<Column>(
      `SELECT column_name, data_type, udt_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL`,
      [table],
    );
    const all = new Map<string, unknown>(Object.entries(values));
    if (!all.has(idColumn) && columns.some((c) => c.column_name === idColumn)) all.set(idColumn, rowId);
    if (table !== "User" && table !== "UserProfile" && !all.has("organizationId")) all.set("organizationId", org);
    for (const c of columns) if (!all.has(c.column_name)) all.set(c.column_name, await sample(client, c, rowId));
    const names = [...all.keys()].map((n) => `"${n}"`).join(", ");
    const params = [...all.keys()].map((_, i) => `$${i + 1}`).join(", ");
    await client.query(`INSERT INTO "${table}" (${names}) VALUES (${params})`, [...all.values()]);
    return rowId;
  }

  const O = await put("User", "O", { id: newCuid() });
  const M1 = await put("User", "M1", { id: newCuid() });
  const M2 = await put("User", "M2", { id: newCuid() });
  seed.extraUsers.push(O, M1, M2);
  const mO = await put("Membership", "mO", { userId: O, role: "owner" });
  await put("Membership", "mM1", { userId: M1, role: "member", taxCode: "TAXCODEM1", vatNumber: "IT123M1", personalTaxRate: 22, iban: "IT60IBANM1", phone: "PHONEM1", addressLine1: "Via M1 1" });
  await put("Membership", "mM2", { userId: M2, role: "member" });
  await put("UserModuleAccess", "accessNotes", { membershipId: mO, module: "notes", level: "manage" });
  await put("UserProfile", "profM1", { userId: M1, signatureStorageKey: "k/firma-m1" });

  // Note: private di M1 (con tutto il contorno), condivisa con O, privata di O, pubblica di M1, in cartelle private.
  const noteM1 = await put("Note", "noteM1", { authorId: M1, isPublic: false, title: secret, content: secret });
  await put("Note", "noteShared", { authorId: M1, isPublic: false, allowedViewerIds: [O], content: "condivisa con O" });
  await put("Note", "noteO", { authorId: O, isPublic: false, content: "privata di O" });
  await put("Note", "notePublicM1", { authorId: M1, isPublic: true, content: "pubblica" });
  const taskPublic = `${prefix}-Task-b`;
  await put("NoteTask", "noteTaskM1", { noteId: noteM1, taskId: taskPublic });
  const keyNoteM1 = `k/${prefix}/allegato-nota-m1`;
  await put("Attachment", "attNoteM1", { entityType: "note", entityId: noteM1, storageKey: keyNoteM1, fileName: secret });
  await put("Comment", "comNoteM1", { entityType: "note", entityId: noteM1, authorId: M1, body: secret });
  await put("TagAssignment", "tagNoteM1", { tagId: `${prefix}-Tag-b`, entityType: "note", entityId: noteM1 });
  await put("TimelineEvent", "tlNoteM1", { entityType: "Note", entityId: noteM1 });
  await put("CollabDoc", "docNoteM1", { name: `note:${noteM1}`, organizationId: org });
  await put("AuditLog", "auditNoteM1", { entityType: "Note", entityId: noteM1, after: JSON.stringify({ content: secret }) });
  await put("AuditLog", "auditNoteO", { entityType: "Note", entityId: id("noteO"), after: JSON.stringify({ content: "di O" }) });

  const folderM1 = await put("NoteFolder", "folderM1", { createdById: M1, isPublic: false, name: secret });
  const folderChild = await put("NoteFolder", "folderChild", { createdById: M1, isPublic: true, parentId: folderM1 });
  await put("NoteFolder", "folderPublic", { createdById: M1, isPublic: true });
  await put("Note", "noteInHidden", { authorId: M1, isPublic: true, folderId: folderM1, content: "pubblica in cartella nascosta" });
  await put("Note", "noteInHiddenChild", { authorId: M1, isPublic: true, folderId: folderChild, content: "pubblica in sottocartella" });
  const fileFolderM1 = await put("FileFolder", "fileFolderM1", { createdById: M1, isPublic: false, name: secret });
  const keyFileM1 = `k/${prefix}/file-privato-m1`;
  await put("Attachment", "attFileM1", { entityType: null, entityId: null, folderId: fileFolderM1, storageKey: keyFileM1 });
  await put("Attachment", "attFileRoot", { entityType: null, entityId: null, folderId: null });

  // Finanza personale e conti.
  const accM1 = await put("MoneyAccount", "accM1", { ownerUserId: M1, name: secret });
  const accO = await put("MoneyAccount", "accO", { ownerUserId: O });
  const accCompany = await put("MoneyAccount", "accCompany", { ownerUserId: null });
  const pcM1 = await put("PersonalClient", "pcM1", { userId: M1, name: secret });
  await put("PersonalClient", "pcO", { userId: O });
  const piM1 = await put("PersonalInvoice", "piM1", { userId: M1, personalClientId: pcM1, toAccountId: accM1 });
  await put("PersonalTaxPayment", "ptM1", { userId: M1 });
  const mmM1 = await put("MoneyMovement", "mmM1", { fromAccountId: accM1, toAccountId: null, reason: secret });
  await put("MoneyMovement", "mmM1Invoice", { fromAccountId: null, toAccountId: null, personalInvoiceId: piM1 });
  await put("MoneyMovement", "mmO", { fromAccountId: accO, toAccountId: accCompany });
  await put("Expense", "exM1", { paidFromAccountId: accM1, moneyMovementId: mmM1, description: secret });
  await put("Payment", "payM1", { moneyMovementId: mmM1 });
  await put("AuditLog", "auditAccM1", { entityType: "MoneyAccount", entityId: accM1, after: JSON.stringify({ name: secret }) });

  // Task e workspace.
  const taskM1 = await put("Task", "taskM1", { ownerId: M1, title: secret });
  await put("Task", "taskOwnO", { ownerId: O, title: "privato di O" });
  await put("Subtask", "subM1", { taskId: taskM1, title: secret });
  await put("TaskTimeEntry", "timeM1", { taskId: taskM1, userId: M1, note: secret });
  await put("Comment", "comTaskM1", { entityType: "task", entityId: taskM1, authorId: M1, body: secret });
  await put("NoteTask", "noteTaskTaskM1", { noteId: id("notePublicM1"), taskId: taskM1 });
  await put("CollabDoc", "docTaskM1", { name: `task:${taskM1}:description`, organizationId: org });
  const wsM1 = await put("KanbanWorkspace", "wsM1", { isPrivate: true, createdById: M1, name: secret });
  const colM1 = await put("KanbanColumn", "colM1", { workspaceId: wsM1 });
  await put("Task", "taskInWsM1", { workspaceId: wsM1, columnId: colM1, ownerId: null, title: secret });
  const wsPub = await put("KanbanWorkspace", "wsPub", { isPrivate: false, createdById: M1 });
  const colPub = await put("KanbanColumn", "colPub", { workspaceId: wsPub });
  await put("Task", "taskInWsPub", { workspaceId: wsPub, columnId: colPub, ownerId: null });

  // Cio' che e' di una persona sola.
  await put("Notification", "nfM1", { userId: M1, title: secret });
  await put("Notification", "nfO", { userId: O });
  await put("EmailAccount", "emM1", { userId: M1, emailAddress: `${secret}@x.test` });
  await put("EmailAccount", "emO", { userId: O, emailAddress: `posta-o-${prefix}@x.test` });
  // Una casella di O scollegata (soft delete): le email di quell'indirizzo arrivate da un altro membro non sono piu' visibili a O nell'app.
  await put("EmailAccount", "emODetached", { userId: O, emailAddress: `scollegata-o-${prefix}@x.test`, deletedAt: new Date() });
  // Le email sincronizzate dalle caselle: quella di M1 non abbinata e' sua e basta; l'abbinata a un cliente la vede chi vede il cliente.
  const commM1Private = await put("Communication", "commM1Private", {
    kind: "email",
    direction: "inbound",
    clientId: null,
    leadId: null,
    subject: secret,
    body: secret,
    fromAddress: "esterno@fuori.test",
    toAddresses: `altro@fuori.test, ${secret}@x.test`,
    createdById: M1,
  });
  await put("Communication", "commM1Matched", {
    kind: "email",
    direction: "inbound",
    clientId: `${prefix}-Client-b`,
    leadId: null,
    subject: "email abbinata al cliente",
    body: "visibile a tutta l'azienda",
    fromAddress: "cliente@fuori.test",
    toAddresses: "m1@azienda.test",
    createdById: M1,
  });
  await put("Communication", "commOUnmatched", {
    kind: "email",
    direction: "inbound",
    clientId: null,
    leadId: null,
    subject: "email non abbinata di O",
    body: "di O",
    fromAddress: "esterno@fuori.test",
    toAddresses: `posta-o-${prefix}@x.test`,
    createdById: O,
  });
  await put("Communication", "commDetachedViaM1", {
    kind: "email",
    direction: "inbound",
    clientId: null,
    leadId: null,
    subject: "email non abbinata arrivata alla casella scollegata di O, sincronizzata da M1",
    body: "non visibile a O",
    fromAddress: "esterno@fuori.test",
    toAddresses: `scollegata-o-${prefix}@x.test`,
    createdById: M1,
  });
  await put("Attachment", "attCommM1", { entityType: "communication", entityId: commM1Private, storageKey: `k/${prefix}/allegato-email-m1`, fileName: secret });
  await put("AuditLog", "auditCommM1", { entityType: "Communication", entityId: commM1Private, after: JSON.stringify({ body: secret }) });
  await put("ApiToken", "tkM1", { userId: M1 });
  await put("ApiToken", "tkO", { userId: O });
  await put("AuditLog", "auditTokenM1", { entityType: "ApiToken", entityId: id("tkM1") });

  return { org, O, M1, M2, secret, keyNoteM1, keyFileM1, ids };
}
