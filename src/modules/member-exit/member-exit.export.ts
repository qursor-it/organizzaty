import { Readable } from "node:stream";
import yazl from "yazl";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { sanitizeRichHtml } from "@/components/editor/sanitize-rich-html";
import { dayKeyInTz } from "@/lib/datetime";
import { percentOf, roundMoney, sumMoney } from "@/lib/money";
import { currentOrganizationId, withOrganization } from "@/lib/organization-context";
import { NotFoundError } from "@/lib/errors";
import { createStorageProvider } from "@/lib/storage";
import type { StorageProvider } from "@/lib/storage/types";
import { PERSONAL_COLUMNS } from "@/modules/exports/export.privacy";
import { MEMBER_EXIT_RULES } from "./member-exit.rules";

/**
 * Archivio dei dati personali di chi esce (C2, task 12): uno zip in flusso, mai salvato.
 * Cosa contiene lo dicono le voci export_erase di MEMBER_EXIT_RULES (member-exit.rules.ts): ogni voce
 * ha la sua parte (ARCHIVE_PARTS) o un'esclusione con motivo, e un test lo lega al registro.
 * Le letture passano da withOrganization con le policy normali; la finanza personale filtra su
 * userId/ownerUserId (nessun bypass, nemmeno per l'owner), le altre righe usano i where del registro.
 * Le righe piccole si leggono prima; le email si leggono a pagine e gli allegati si leggono dallo
 * storage uno alla volta, entrambi scritti nello zip in flusso. Gli allegati hanno un tetto comune di 100 MB.
 */

const BOM = "\uFEFF";

export function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const plain = typeof value === "object" && value !== null && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);
  const text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === "boolean"
        ? value ? "si" : "no"
        : Buffer.isBuffer(value)
          ? "(dato binario)"
          : plain
            ? JSON.stringify(value)
            : String(value);
  // Una cella che sembra una formula non deve essere eseguita da un foglio di calcolo.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-\d+([.,]\d+)?$/.test(text) ? `'${text}` : text;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** CSV UTF-8 con BOM e separatore ";" come gli altri export. */
function csv(headers: string[], rows: unknown[][]): Buffer {
  const lines = [headers.map(cell).join(";"), ...rows.map((r) => r.map(cell).join(";"))];
  return Buffer.from(BOM + lines.join("\r\n") + "\r\n", "utf8");
}

const money = (d: { toString(): string } | null | undefined) => (d == null ? "" : d.toString().replace(".", ","));
/** Anno civile di Roma, come la finanza personale (dayKeyInTz). */
const romeYear = (d: Date) => Number(dayKeyInTz(d).slice(0, 4));
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");

export const ATTACHMENT_CAP_BYTES = 100 * 1024 * 1024;
const EMAIL_PAGE = 200;
/** Id per query nell'IN delle email: sotto il limite dei parametri di Postgres. */
const EMAIL_ID_BLOCK = 1000;

const PROFILE_LABELS: Record<string, string> = {
  vatNumber: "Partita IVA",
  taxCode: "Codice fiscale",
  taxRegime: "Regime fiscale",
  contributoPrevidenzialeRate: "Contributo previdenziale (%)",
  personalTaxRate: "Accantonamento tasse personale (%)",
  companyTaxRate: "Accantonamento tasse aziendale (%)",
  personalMainAccountId: "Conto principale personale (id)",
  personalTaxAccountId: "Conto tasse personale (id)",
  companyMainAccountId: "Conto principale aziendale (id)",
  companyTaxAccountId: "Conto tasse aziendale (id)",
  defaultMoneyAccountId: "Conto predefinito per gli incassi (id)",
  email: "Email",
  phone: "Telefono",
  website: "Sito web",
  pec: "PEC",
  sdi: "Codice SDI",
  addressLine1: "Indirizzo",
  addressLine2: "Indirizzo (seconda riga)",
  city: "Citta'",
  postalCode: "CAP",
  province: "Provincia",
  country: "Paese",
  iban: "IBAN",
  bankName: "Banca",
  logoUrl: "Logo",
};

/** Dove sta nell'archivio la parte di ogni voce export_erase del registro (il test lo lega al registro). */
const GENERIC_CSV: Record<string, string> = Object.fromEntries(
  [
    "Note/NoteTask",
    "Note/Comment",
    "Note/TimelineEvent",
    "Note/TagAssignment",
    "Task/Subtask",
    "Task/TaskTimeEntry",
    "Task/NoteTask",
    "Task/Comment",
    "Task/TimelineEvent",
    "Task/TagAssignment",
    "KanbanWorkspace",
    "KanbanWorkspace/KanbanColumn",
    "Communication/Comment",
    "Communication/TimelineEvent",
    "Communication/TagAssignment",
  ].map((k) => [k, `dati-collegati/${k.replace("/", "-")}.csv`]),
);
export const ARCHIVE_PARTS: Record<string, string> = {
  Note: "note-private/",
  "Note/Attachment": "note-private/allegati/",
  NoteFolder: "note-private/",
  FileFolder: "file-privati/",
  "FileFolder/Attachment": "file-privati/",
  Communication: "email-personali/email.csv",
  "Communication/Attachment": "email-personali/allegati/",
  Task: "task-privati.csv",
  Activity: "attivita.csv",
  "Task/Attachment": "task-privati-allegati/",
  PersonalClient: "finanza-personale/clienti.csv",
  "PersonalClient/PersonalInvoice": "finanza-personale/fatture.csv",
  PersonalInvoice: "finanza-personale/fatture.csv",
  PersonalTaxPayment: "finanza-personale/versamenti-tasse.csv",
  MoneyAccount: "finanza-personale/conti.csv",
  MoneyMovement: "finanza-personale/movimenti.csv",
  ...GENERIC_CSV,
};
/** Voci export_erase che non hanno un file proprio, con il motivo. */
export const ARCHIVE_EXCLUDED: Record<string, string> = {
  "Note/CollabDoc": "stato binario dell'editor collaborativo: il testo della nota e' gia' nell'HTML",
};
/** Il registro tecnico delle modifiche non e' contenuto dell'utente. */
export function archivePartFor(key: string): { part: string } | { excluded: string } | null {
  if (key.startsWith("Membership.")) return { part: "profilo-fiscale.csv" };
  if (key.endsWith("/AuditLog")) return { excluded: "registro tecnico delle modifiche (AuditLog): non e' contenuto dell'utente" };
  if (ARCHIVE_PARTS[key]) return { part: ARCHIVE_PARTS[key]! };
  if (ARCHIVE_EXCLUDED[key]) return { excluded: ARCHIVE_EXCLUDED[key]! };
  return null;
}

const ATTACHMENT_KEYS: [string, string][] = [
  ["Communication/Attachment", "email"],
  ["Note/Attachment", "note"],
  ["Task/Attachment", "task"],
  ["FileFolder/Attachment", "file"],
];

/** Gli id delle righe di una voce del registro: stesso where dell'uscita ($1 = persona, $2 = azienda). */
async function pickIds(userId: string, organizationId: string, table: string, key: string): Promise<string[]> {
  const where = MEMBER_EXIT_RULES[key]?.where;
  if (!where) throw new Error(`MEMBER_EXIT_RULES senza where per ${key}`);
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT "id" FROM "${table}" WHERE ${where}`, userId, organizationId);
  return rows.map((r) => r.id);
}

async function pickAttachmentIds(userId: string, organizationId: string): Promise<string[]> {
  const ids = await Promise.all(ATTACHMENT_KEYS.map(([key]) => pickIds(userId, organizationId, "Attachment", key)));
  return [...new Set(ids.flat())];
}

/** Byte di tutti gli allegati che entrerebbero nell'archivio (prima del tetto): per l'avviso prima dello scaricamento. */
export async function memberExportAttachmentBytes(actor: AuthUser): Promise<number> {
  const organizationId = await currentOrganizationId();
  return withOrganization(organizationId, async () => {
    const ids = await pickAttachmentIds(actor.id, organizationId);
    if (ids.length === 0) return 0;
    const sum = await prisma.attachment.aggregate({ where: { id: { in: ids }, organizationId }, _sum: { fileSize: true } });
    return sum._sum.fileSize ?? 0;
  });
}

const README = (counts: Record<string, number>, fileNames: string[], omitted: string[]) => {
  const has = (prefix: string) => fileNames.some((f) => f.startsWith(prefix)) || (prefix === "email-personali/" && (counts.email ?? 0) > 0);
  const lines = [
    "ARCHIVIO DEI TUOI DATI PERSONALI",
    "",
    "Questo archivio contiene i dati che erano solo tuoi nell'azienda che hai lasciato.",
    "I file CSV si aprono con un foglio di calcolo (UTF-8, separatore punto e virgola, importi con la virgola).",
    "",
  ];
  if (fileNames.length === 0 && (counts.email ?? 0) === 0 && !counts["cartelle-file"]) {
    lines.push("Non risultano dati personali da esportare: questo e' l'unico file.");
    return lines.join("\r\n") + "\r\n";
  }
  if (has("finanza-personale/") || has("profilo-fiscale.csv")) {
    lines.push(
      "finanza-personale/: clienti, fatture, versamenti delle tasse, i tuoi conti personali e tutti i movimenti che toccano",
      "uno dei tuoi conti, anche quelli che restano all'azienda: li vedi dal tuo lato, senza i dati dell'altra parte.",
      "Il riepilogo dell'accantonamento e' per anno di Roma e conta le sole fatture personali (non gli incassi aziendali).",
      "profilo-fiscale.csv: partita IVA, codice fiscale, regime, percentuali e recapiti che avevi indicato nell'azienda.",
    );
  }
  if (has("note-private/")) lines.push("note-private/: una pagina HTML per nota (canvas e fogli di calcolo in .json), con le cartelle come cartelle. Le note nel cestino hanno [cestino] nel nome.");
  if (has("email-personali/")) lines.push("email-personali/: le email non abbinate a un cliente o a un lead delle tue caselle (anche quelle scollegate), con i loro allegati.");
  if (has("task-privati")) lines.push("task-privati.csv e task-privati-allegati/: i task privati che escono con te e i loro allegati.");
  if (has("file-privati/") || counts["cartelle-file"]) lines.push("file-privati/: i file caricati nelle tue cartelle private, con le cartelle.");
  if (has("dati-collegati/")) lines.push("dati-collegati/: commenti, cronologia, tag, sottotask, tempi tuoi, attivita' collegate e le bacheche e colonne private.");
  lines.push("", "File dell'archivio:", ...fileNames.map((f) => `- ${f}`));
  lines.push("", "Righe per tipo: " + Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", ") + ".");
  if (omitted.length > 0) {
    lines.push("", "Allegati non inclusi (oltre il limite di 100 MB in totale nell'archivio):", ...omitted.map((n) => `- ${n}`));
  }
  lines.push("", "Se un allegato non si e' potuto leggere dallo spazio dei file, trovi i suoi nomi in allegati-non-trovati.txt.");
  return lines.join("\r\n") + "\r\n";
};

export interface MemberExportOptions {
  /** Lo storage da cui leggere gli allegati; di default quello dell'edizione. */
  storage?: StorageProvider;
  /** Tetto in byte degli allegati nello zip (default 100 MB). */
  attachmentCapBytes?: number;
}

/** Un nome adatto a un percorso dello zip: mai ".", ".." o vuoto, niente punti e spazi finali (Windows). */
export function safeName(s: string): string {
  const name = s
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\p{Cc}/gu, "_")
    .replace(/[. ]+$/, "")
    .trim()
    .slice(0, 120);
  return name === "" || /^\.+$/.test(name) ? "_" : name;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function buildMemberExport(
  actor: AuthUser,
  opts: MemberExportOptions = {},
): Promise<{ stream: Readable; fileName: string; counts: Record<string, number> }> {
  const organizationId = await currentOrganizationId();
  const userId = actor.id;

  const data = await withOrganization(organizationId, async () => {
    const [clients, invoices, taxPayments, accounts, membership] = await Promise.all([
      prisma.personalClient.findMany({ where: { userId, organizationId }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
      prisma.personalInvoice.findMany({ where: { userId, organizationId }, orderBy: [{ issueDate: "asc" }, { id: "asc" }] }),
      prisma.personalTaxPayment.findMany({ where: { userId, organizationId }, orderBy: [{ paidAt: "asc" }, { id: "asc" }] }),
      prisma.moneyAccount.findMany({ where: { ownerUserId: userId, organizationId }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
      prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } } }),
    ]);
    const accountIds = accounts.map((a) => a.id);
    const invoiceIds = invoices.map((i) => i.id);
    const movements =
      accountIds.length === 0 && invoiceIds.length === 0
        ? []
        : await prisma.moneyMovement.findMany({
            where: {
              organizationId,
              OR: [
                { fromAccountId: { in: accountIds } },
                { toAccountId: { in: accountIds } },
                { personalInvoiceId: { in: invoiceIds } },
              ],
            },
            orderBy: [{ movementDate: "asc" }, { id: "asc" }],
          });
    // Dell'altro conto di un movimento serve solo sapere se e' dell'azienda (senza proprietario) o di un altro membro.
    const otherIds = [...new Set(movements.flatMap((m) => [m.fromAccountId, m.toAccountId]).filter((x): x is string => x !== null && !accountIds.includes(x)))];
    const others = otherIds.length === 0 ? [] : await prisma.moneyAccount.findMany({ where: { id: { in: otherIds }, organizationId }, select: { id: true, ownerUserId: true } });
    const otherOwned = new Map(others.map((a) => [a.id, a.ownerUserId !== null]));
    // Le righe dell'archivio sono quelle delle voci export_erase di MEMBER_EXIT_RULES: stesso where dell'uscita.
    const pick = (table: string, key: string) => pickIds(userId, organizationId, table, key);
    const [noteIds, folderIds, commIds, taskIds, attIds, fileFolderIds] = await Promise.all([
      pick("Note", "Note"),
      pick("NoteFolder", "NoteFolder"),
      pick("Communication", "Communication"),
      pick("Task", "Task"),
      pickAttachmentIds(userId, organizationId),
      pick("FileFolder", "FileFolder"),
    ]);
    const fileFolders = await prisma.fileFolder.findMany({ where: { id: { in: fileFolderIds }, organizationId } });
    // Figli senza modello comodo: tutte le colonne della riga, con lo stesso where del registro.
    const related: Record<string, Record<string, unknown>[]> = {};
    for (const key of Object.keys(GENERIC_CSV)) {
      const where = MEMBER_EXIT_RULES[key]?.where;
      if (!where) throw new Error(`MEMBER_EXIT_RULES senza where per ${key}`);
      const table = key.split("/").at(-1)!;
      related[key] = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM "${table}" WHERE ${where}${key === "Task/TaskTimeEntry" ? ` AND "userId" = $1` : ""}`, userId, organizationId);
    }
    const notes = await prisma.note.findMany({ where: { id: { in: noteIds }, organizationId }, orderBy: { id: "asc" } });
    const folders = await prisma.noteFolder.findMany({ where: { id: { in: folderIds }, organizationId } });
    const tasks = await prisma.task.findMany({ where: { id: { in: taskIds }, organizationId }, orderBy: [{ code: "asc" }, { id: "asc" }] });
    const attachments = await prisma.attachment.findMany({ where: { id: { in: attIds }, organizationId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    return { clients, invoices, taxPayments, accounts, membership, movements, notes, folders, commIds, tasks, attachments, fileFolders, related, otherOwned };
  });

  const { clients, invoices, taxPayments, accounts, membership, movements, notes, folders, commIds, tasks, attachments, fileFolders, related, otherOwned } = data;
  const files: { name: string; body: Buffer }[] = [];
  const counts: Record<string, number> = {};
  const add = (name: string, key: string, headers: string[], rows: unknown[][]) => {
    if (rows.length === 0) return;
    files.push({ name, body: csv(headers, rows) });
    counts[key] = rows.length;
  };

  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  add(
    "finanza-personale/clienti.csv",
    "clienti",
    ["Nome", "Partita IVA o codice fiscale", "Email", "Note", "Creato il", "Eliminato il"],
    clients.map((c) => [c.name, c.vatOrTaxCode, c.email, c.notes, day(c.createdAt), day(c.deletedAt)]),
  );
  add(
    "finanza-personale/fatture.csv",
    "fatture",
    ["Numero", "Cliente", "Data emissione", "Descrizione", "Importo", "Valuta", "Stato", "Incassata il", "Percentuale tasse", "Note", "Eliminata il"],
    invoices.map((i) => [
      i.number,
      clientName.get(i.personalClientId) ?? "",
      day(i.issueDate),
      i.description,
      money(i.amount),
      i.currency,
      i.status,
      day(i.paidAt),
      money(i.taxPercent),
      i.notes,
      day(i.deletedAt),
    ]),
  );
  add(
    "finanza-personale/versamenti-tasse.csv",
    "versamenti",
    ["Data", "Importo", "Valuta", "Nota", "Eliminato il"],
    taxPayments.map((p) => [day(p.paidAt), money(p.amount), p.currency, p.note, day(p.deletedAt)]),
  );
  add(
    "finanza-personale/conti.csv",
    "conti",
    ["Nome", "Tipo", "Valuta", "Saldo iniziale", "Attivo", "Note", "Eliminato il"],
    accounts.map((a) => [a.name, a.type, a.currency, money(a.initialBalance), a.isActive, a.notes, day(a.deletedAt)]),
  );

  // Movimenti visti dal suo lato: dell'altro conto non si dice il nome (puo' essere dell'azienda o di un collega).
  const mine = new Map(accounts.map((a) => [a.id, a.name]));
  const invoiceNumber = new Map(invoices.map((i) => [i.id, i.number]));
  const side = (id: string | null) => (id === null ? "Esterno" : (mine.get(id) ?? (otherOwned.get(id) ? "Conto di un altro membro" : "Conto dell'azienda")));
  add(
    "finanza-personale/movimenti.csv",
    "movimenti",
    ["Data", "Direzione", "Importo", "Valuta", "Da", "A", "Fattura personale", "Causale", "Note", "Eliminato il"],
    movements.map((m) => {
      const from = m.fromAccountId !== null && mine.has(m.fromAccountId);
      const to = m.toAccountId !== null && mine.has(m.toAccountId);
      const direction = from && to ? "Giroconto" : from ? "Uscita" : to ? "Entrata" : "Incasso fattura personale";
      return [
        day(m.movementDate),
        direction,
        money(m.amount),
        m.currency,
        side(m.fromAccountId),
        side(m.toAccountId),
        m.personalInvoiceId ? (invoiceNumber.get(m.personalInvoiceId) ?? "") : "",
        m.reason,
        m.notes,
        day(m.deletedAt),
      ];
    }),
  );

  // Riepilogo dell'accantonamento: per anno di incasso, con la percentuale di ogni fattura o quella generale.
  const defaultRate = membership?.personalTaxRate?.toNumber() ?? 0;
  const years = new Set<number>();
  for (const i of invoices) if (!i.deletedAt && i.status === "paid" && i.paidAt) years.add(romeYear(i.paidAt));
  for (const p of taxPayments) if (!p.deletedAt) years.add(romeYear(p.paidAt));
  add(
    "finanza-personale/riepilogo-accantonamento.csv",
    "riepilogo",
    ["Anno", "Incassato (fatture personali)", "Tasse accantonate (fatture personali)", "Tasse versate", "Da versare"],
    [...years]
      .sort((a, b) => a - b)
      .map((y) => {
        const paid = invoices.filter((i) => !i.deletedAt && i.status === "paid" && i.paidAt && romeYear(i.paidAt) === y);
        const collected = sumMoney(paid.map((i) => i.amount.toNumber()));
        const accrued = sumMoney(paid.map((i) => percentOf(i.amount.toNumber(), i.taxPercent?.toNumber() ?? defaultRate)));
        const versed = sumMoney(taxPayments.filter((p) => !p.deletedAt && romeYear(p.paidAt) === y).map((p) => p.amount.toNumber()));
        return [y, collected, accrued, versed, roundMoney(accrued - versed)];
      }),
  );

  // Profilo fiscale: solo se ha indicato qualcosa (i valori di default non sono dati suoi).
  if (membership) {
    const row = membership as unknown as Record<string, unknown>;
    const cols = PERSONAL_COLUMNS.Membership;
    const filled = cols.some((c) => {
      const v = row[c];
      if (v === null || v === undefined) return false;
      if (c === "taxRegime") return v !== "ordinario";
      if (c === "country") return v !== "IT";
      if (c === "contributoPrevidenzialeRate") return Number(String(v)) !== 0;
      return true;
    });
    if (filled) {
      files.push({
        name: "profilo-fiscale.csv",
        body: csv(
          cols.map((c) => PROFILE_LABELS[c] ?? c),
          [cols.map((c) => (row[c] !== null && typeof row[c] === "object" ? String(row[c]) : row[c]))],
        ),
      });
      counts.profilo = 1;
    }
  }

  // Note private: un HTML per nota, cartelle come cartelle (solo quelle che escono con lui).
  const pathIn = (list: { id: string; name: string; parentId: string | null }[]) => {
    const byId = new Map(list.map((fo) => [fo.id, fo]));
    return (id: string | null): string[] => {
      const parts: string[] = [];
      for (let cur = id ? byId.get(id) : undefined, guard = 0; cur && guard < 100; guard++) {
        parts.unshift(safeName(cur.name));
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return parts;
    };
  };
  const folderPath = pathIn(folders);
  const fileFolderPath = pathIn(fileFolders);
  const used = new Set<string>();
  for (const n of notes) {
    const dir = ["note-private", ...folderPath(n.folderId)].join("/");
    const base = safeName(n.title ?? "Senza titolo");
    const mark = n.deletedAt ? " [cestino]" : "";
    let name = `${dir}/${base}${mark}.html`;
    for (let i = 2; used.has(name); i++) name = `${dir}/${base}${mark} (${i}).html`;
    used.add(name);
    if (n.type !== "TEXT") {
      files.push({ name: name.replace(/\.html$/, ".json"), body: Buffer.from(n.content, "utf8") });
      continue;
    }
    const html =
      `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${esc(n.title ?? "Senza titolo")}</title></head><body>` +
      `<h1>${esc(n.title ?? "Senza titolo")}</h1><p>Creata il ${day(n.createdAt)}, ultima modifica ${day(n.updatedAt)}${n.deletedAt ? ", nel cestino dal " + day(n.deletedAt) : ""}</p>` +
      `${sanitizeRichHtml(n.content)}</body></html>`;
    files.push({ name, body: Buffer.from(html, "utf8") });
  }
  if (notes.length > 0) counts.note = notes.length;

  // Le email si leggono a pagine e si scrivono in flusso: una casella vecchia ne ha decine di migliaia.
  const attachmentNames = new Map<string, string[]>();
  for (const a of attachments) {
    if (a.entityId && a.entityType?.toLowerCase() === "communication") {
      attachmentNames.set(a.entityId, [...(attachmentNames.get(a.entityId) ?? []), a.fileName]);
    }
  }
  async function* emailChunks(): AsyncGenerator<Buffer> {
    yield csv(["Data", "Direzione", "Mittente", "Destinatari", "Oggetto", "Testo", "Allegati", "Eliminata il"], []);
    // L'ordine (data, id) si fissa prima, con l'IN a blocchi: una sola query con decine di migliaia di id supererebbe il limite dei parametri.
    const dated: { occurredAt: Date; id: string }[] = [];
    for (let i = 0; i < commIds.length; i += EMAIL_ID_BLOCK) {
      const block = commIds.slice(i, i + EMAIL_ID_BLOCK);
      dated.push(
        ...(await withOrganization(organizationId, () =>
          prisma.communication.findMany({ where: { id: { in: block }, organizationId }, select: { id: true, occurredAt: true } }),
        )),
      );
    }
    dated.sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    for (let i = 0; i < dated.length; i += EMAIL_PAGE) {
      const order = new Map(dated.slice(i, i + EMAIL_PAGE).map((d, n) => [d.id, n]));
      const rows: Prisma.CommunicationGetPayload<true>[] = await withOrganization(organizationId, () =>
        prisma.communication.findMany({ where: { id: { in: [...order.keys()] }, organizationId } }),
      );
      const page = rows.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
      if (page.length === 0) continue;
      const body = csv([], page.map((c) => [
        c.occurredAt.toISOString(),
        c.direction,
        c.fromAddress,
        c.toAddresses,
        c.subject,
        c.body,
        (attachmentNames.get(c.id) ?? []).join(", "),
        day(c.deletedAt),
      ]));
      // csv() mette sempre una riga di intestazioni (vuota qui): si toglie il BOM e la riga vuota.
      yield body.subarray(Buffer.byteLength(BOM + "\r\n"));
    }
  }
  if (commIds.length > 0) counts.email = commIds.length;
  add(
    "task-privati.csv",
    "task",
    ["Codice", "Titolo", "Descrizione", "Stato", "Priorita", "Scadenza", "Creato il", "Eliminato il"],
    tasks.map((k) => [k.code, k.title, k.description, k.status, k.priority, day(k.dueDate), day(k.createdAt), day(k.deletedAt)]),
  );

  for (const [key, rows] of Object.entries(related)) {
    if (rows.length === 0) continue;
    const headers = Object.keys(rows[0]!);
    add(GENERIC_CSV[key]!, key, headers, rows.map((r) => headers.map((h) => r[h])));
  }

  // Allegati (email, note, task, file delle cartelle private): nello zip fino al tetto comune, gli altri solo elencati.
  const noteTitle = new Map(notes.map((n) => [n.id, safeName(n.title ?? n.id)]));
  const taskCode = new Map(tasks.map((k) => [k.id, safeName(k.code)]));
  const targetDir = (a: (typeof attachments)[number]): string => {
    const type = (a.entityType ?? "").toLowerCase().replace(/[_ -]/g, "");
    if (!a.entityType) return ["file-privati", ...fileFolderPath(a.folderId)].join("/");
    if (type === "note") return `note-private/allegati/${noteTitle.get(a.entityId ?? "") ?? safeName(a.entityId ?? "")}`;
    if (type === "task") return `task-privati-allegati/${taskCode.get(a.entityId ?? "") ?? safeName(a.entityId ?? "")}`;
    return `email-personali/allegati/${safeName(a.entityId ?? "")}`;
  };
  const cap = opts.attachmentCapBytes ?? ATTACHMENT_CAP_BYTES;
  const included: { path: string; key: string; label: string }[] = [];
  const omitted: string[] = [];
  let total = 0;
  const usedAtt = new Set<string>();
  for (const a of attachments) {
    const dir = targetDir(a);
    const label = `${dir}/${safeName(a.fileName)}`;
    if (total + a.fileSize > cap) {
      omitted.push(label);
      continue;
    }
    total += a.fileSize;
    let path = `${dir}/${safeName(a.fileName)}`;
    for (let i = 2; usedAtt.has(path); i++) path = `${dir}/${i}-${safeName(a.fileName)}`;
    usedAtt.add(path);
    included.push({ path, key: a.storageKey, label });
  }
  if (attachments.length > 0) counts.allegati = included.length;
  const storage = included.length > 0 ? (opts.storage ?? createStorageProvider()) : null;

  if (fileFolders.length > 0) counts["cartelle-file"] = fileFolders.length;
  const zip = new yazl.ZipFile();
  const mtime = new Date();
  const options = { mtime, forceDosTimestamp: true } as const;
  zip.addBuffer(Buffer.from(README(counts, [...files.map((f) => f.name), ...(commIds.length > 0 ? ["email-personali/email.csv"] : []), ...(included.length > 0 ? [`${included.length} allegati`] : [])], omitted), "utf8"), "LEGGIMI.txt", options);
  for (const f of files) zip.addBuffer(f.body, f.name, options);
  for (const fo of fileFolders) zip.addEmptyDirectory(`file-privati/${fileFolderPath(fo.id).join("/")}/`, { mtime, forceDosTimestamp: true });
  // Email e allegati vanno in flusso nello zip, uno alla volta: mai interi in memoria.
  const output = zip.outputStream as Readable;
  let current: Readable | null = null;
  let closed = false;
  output.once("close", () => {
    closed = true;
    current?.destroy();
  });
  const feed = async (source: Readable, path: string) => {
    current = source;
    const ended = new Promise<void>((res, rej) => {
      source.once("end", res);
      source.once("error", rej);
      source.once("close", () => (closed ? rej(new Error("Archivio interrotto")) : res()));
    });
    zip.addReadStream(source, path, { ...options, compress: false });
    await ended;
    current = null;
  };
  void (async () => {
    const missing: string[] = [];
    try {
      if (commIds.length > 0) await feed(Readable.from(emailChunks()), "email-personali/email.csv");
      for (const item of included) {
        let source: Readable;
        try {
          source = await storage!.getStream(item.key);
        } catch (e) {
          // Un allegato illeggibile non ferma l'archivio: si elenca. Nel log solo la chiave.
          if (!(e instanceof NotFoundError)) console.error(`[member-export] allegato illeggibile (${item.key}):`, e instanceof Error ? e.message : e);
          missing.push(item.label);
          continue;
        }
        await feed(source, item.path);
      }
      if (missing.length > 0) {
        zip.addBuffer(Buffer.from(missing.join("\r\n") + "\r\n", "utf8"), "allegati-non-trovati.txt", options);
        counts["allegati-non-trovati"] = missing.length;
      }
      zip.end();
    } catch (e) {
      output.destroy(e instanceof Error ? e : new Error(String(e)));
    }
  })();

  const stamp = mtime.toISOString().slice(0, 10);
  return { stream: output, fileName: `miei-dati-personali-${stamp}.zip`, counts };
}
