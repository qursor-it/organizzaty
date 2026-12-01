import crypto from "node:crypto";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { isOwner, requirePermission, type AuthUser } from "@/lib/permissions";
import { encrypt, decrypt } from "@/lib/auth/encrypt";
import { idSchema } from "@/lib/validation";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import * as repo from "./email-account.repository";
import {
  canManageEmailAccounts,
  canManageOwnEmailAccount,
} from "./email-account.permissions";
import { canManageClients, canReadClients } from "@/modules/clients/client.permissions";
import { canManageLeads, canReadLeads } from "@/modules/leads/lead.permissions";
import type { EmailWithMatch } from "@/modules/communications/communication.repository";
import { buildMatchCandidates } from "./email-match";
import {
  createEmailAccountSchema,
  createLeadFromEmailSchema,
  emailInboxQuerySchema,
  linkEmailSchema,
  sendEmailSchema,
  updateEmailAccountSchema,
} from "./email-account.schema";
import type {
  EmailAccountData,
  EmailAccountOverview,
  EmailDetail,
  EmailInbox,
  EmailListItem,
  EmailSyncStatus,
  EntitySuggestion,
  LinkEmailResult,
  SyncResult,
} from "./email-account.types";

export async function listEmailAccounts(
  actor: AuthUser,
): Promise<EmailAccountData[]> {
  requirePermission(canManageEmailAccounts(actor));
  return repo.listForUser(actor.id);
}

export async function createEmailAccount(
  actor: AuthUser,
  input: unknown,
): Promise<EmailAccountData> {
  requirePermission(canManageEmailAccounts(actor));
  const data = createEmailAccountSchema.parse(input);

  const existing = await repo.findByEmail(actor.id, data.emailAddress);
  if (existing) throw new ConflictError("Account email già configurato");

  const encryptedPassword = encrypt(data.password);
  const created = await repo.create({
    userId: actor.id,
    label: data.label,
    emailAddress: data.emailAddress,
    imapHost: data.imapHost,
    imapPort: data.imapPort,
    smtpHost: data.smtpHost,
    smtpPort: data.smtpPort,
    encryptedPassword,
  });

  await writeAuditLog({
    ...auditActor(actor),
    action: "email_account.create",
    entityType: "EmailAccount",
    entityId: created.id,
    after: { emailAddress: data.emailAddress, label: data.label },
  });

  return created;
}

export async function updateEmailAccount(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<EmailAccountData> {
  const account = await repo.findById(id);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(
    canManageOwnEmailAccount(actor, account.userId),
    "Non puoi modificare questo account email",
  );

  const data = updateEmailAccountSchema.parse(input);
  const updateData: Parameters<typeof repo.update>[1] = {
    label: data.label,
    imapHost: data.imapHost,
    imapPort: data.imapPort,
    smtpHost: data.smtpHost,
    smtpPort: data.smtpPort,
    syncEnabled: data.syncEnabled,
  };

  if (data.password) {
    updateData.encryptedPassword = encrypt(data.password);
  }

  const updated = await repo.update(id, updateData);

  await writeAuditLog({
    ...auditActor(actor),
    action: "email_account.update",
    entityType: "EmailAccount",
    entityId: id,
    before: { label: account.label },
    after: { label: updated.label, syncEnabled: updated.syncEnabled },
  });

  return updated;
}

export async function deleteEmailAccount(
  actor: AuthUser,
  id: string,
): Promise<void> {
  const account = await repo.findById(id);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(
    canManageOwnEmailAccount(actor, account.userId),
    "Non puoi eliminare questo account email",
  );

  await repo.softDelete(id);

  await writeAuditLog({
    ...auditActor(actor),
    action: "email_account.delete",
    entityType: "EmailAccount",
    entityId: id,
    before: { emailAddress: account.emailAddress, label: account.label },
  });
}

/**
 * ImapFlow emette `error` quando il socket cade (es. ECONNRESET dal server a sync ferma).
 * Senza listener l'evento diventa un uncaughtException del processo: le operazioni in
 * corso falliscono comunque da sole, qui basta registrarlo.
 */
function logImapSocketError(error: Error & { code?: string }): void {
  console.error("[email] connessione IMAP caduta:", error.code ?? error.message);
}

export async function testConnection(
  actor: AuthUser,
  id: string,
): Promise<{ imap: boolean; smtp: boolean; error?: string }> {
  const account = await repo.findByIdWithPassword(id);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(canManageOwnEmailAccount(actor, account.userId));

  const password = decrypt(account.encryptedPassword);
  const result = { imap: false, smtp: false, error: undefined as string | undefined };

  try {
    const { ImapFlow } = await import("imapflow");
    const client = new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: true,
      auth: { user: account.emailAddress, pass: password },
      logger: false,
    });
    client.on("error", logImapSocketError);
    await client.connect();
    await client.logout();
    result.imap = true;
  } catch (e) {
    result.error = `IMAP: ${e instanceof Error ? e.message : "Connessione fallita"}`;
    return result;
  }

  try {
    const nodemailer = await import("nodemailer");
    const transport = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: true,
      auth: { user: account.emailAddress, pass: password },
    });
    await transport.verify();
    transport.close();
    result.smtp = true;
  } catch (e) {
    result.error = `SMTP: ${e instanceof Error ? e.message : "Connessione fallita"}`;
  }

  return result;
}

export async function sendEmail(
  actor: AuthUser,
  input: unknown,
): Promise<{ messageId: string }> {
  requirePermission(canManageEmailAccounts(actor));
  const data = sendEmailSchema.parse(input);

  const account = await repo.findByIdWithPassword(data.emailAccountId);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(canManageOwnEmailAccount(actor, account.userId));

  const password = decrypt(account.encryptedPassword);

  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: account.smtpHost,
    port: account.smtpPort,
    secure: true,
    auth: { user: account.emailAddress, pass: password },
  });

  const info = await transport.sendMail({
    from: account.emailAddress,
    to: data.to,
    subject: data.subject,
    html: data.body,
    text: htmlToPlainText(data.body),
  });
  transport.close();

  // Senza un cliente/lead indicato si prova il match sul destinatario: così
  // anche un'email scritta da zero finisce nel profilo giusto.
  let entity: { clientId?: string; leadId?: string } = {
    clientId: data.clientId,
    leadId: data.leadId,
  };
  if (!entity.clientId && !entity.leadId) {
    const { buildMatchCandidates, matchEmailAddresses } = await import(
      "./email-match"
    );
    entity =
      (await matchEmailAddresses(
        buildMatchCandidates(null, data.to, [account.emailAddress]),
      )) ?? {};
  }

  const record = {
    kind: "email" as const,
    direction: "outbound" as const,
    subject: data.subject,
    body: data.body,
    fromAddress: account.emailAddress.toLowerCase(),
    toAddresses: data.to.toLowerCase(),
    externalId: info.messageId,
  };
  if (entity.clientId || entity.leadId) {
    const { createCommunication } = await import(
      "@/modules/communications/communication.service"
    );
    await createCommunication(actor, {
      ...record,
      clientId: entity.clientId,
      leadId: entity.leadId,
    });
  } else {
    // Senza controparte nota resta nella casella come "da collegare": la
    // comunicazione di dominio vuole un cliente o un lead, la casella no.
    const commRepo = await import("@/modules/communications/communication.repository");
    await commRepo.createIfNew({
      ...record,
      occurredAt: new Date(),
      createdById: actor.id,
    });
  }

  return { messageId: info.messageId };
}

export async function syncEmailAccount(
  actor: AuthUser,
  id: string,
): Promise<SyncResult> {
  const account = await repo.findByIdWithPassword(id);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(canManageOwnEmailAccount(actor, account.userId));

  return performSync(account);
}

/**
 * Sincronizza le caselle dell'azienda di chi chiama (l'elenco è filtrato
 * dall'azienda del contesto). Il cron che gira su tutte le aziende sarà una
 * rotta interna a parte, fase B3.
 */
export async function syncAllAccounts(): Promise<SyncResult[]> {
  const accounts = await repo.listSyncEnabled();
  const results: SyncResult[] = [];
  for (const account of accounts) {
    try {
      results.push(await performSync(account));
    } catch (e) {
      results.push({
        accountId: account.id,
        emailAddress: account.emailAddress,
        newEmails: 0,
        matched: 0,
        unmatched: 0,
        errors: [e instanceof Error ? e.message : "Errore sconosciuto"],
      });
    }
  }
  return results;
}

export async function forceResync(
  actor: AuthUser,
  id: string,
): Promise<SyncResult> {
  const account = await repo.findByIdWithPassword(id);
  if (!account) throw new NotFoundError("Account email non trovato");
  requirePermission(canManageOwnEmailAccount(actor, account.userId));

  await repo.resetLastSync(id);
  return performSync({ ...account, lastSyncAt: null });
}

function htmlToPlainText(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export async function listEmailHistory(
  actor: AuthUser,
): Promise<import("@/modules/communications/communication.repository").EmailWithMatch[]> {
  requirePermission(canManageEmailAccounts(actor));

  const accounts = await repo.listForUser(actor.id);
  if (accounts.length === 0) return [];

  const addresses = accounts.map((a) => a.emailAddress);
  const commRepo = await import("@/modules/communications/communication.repository");
  return commRepo.listEmailsByAddresses(addresses);
}

/**
 * Pagina della cronologia email col totale VERO: la lista dell'agente non
 * deve caricare tutto per mostrarne 10, né filtrare `soloSenzaMatch` dopo un
 * fetch troncato (il filtro va nel database, altrimenti il totale mente e i
 * match vecchi spariscono).
 */
export async function listEmailHistoryPage(
  actor: AuthUser,
  options: { onlyUnmatched?: boolean; limit: number },
): Promise<{
  items: import("@/modules/communications/communication.repository").EmailWithMatch[];
  total: number;
}> {
  requirePermission(canManageEmailAccounts(actor));

  const accounts = await repo.listForUser(actor.id);
  if (accounts.length === 0) return { items: [], total: 0 };

  const addresses = accounts.map((a) => a.emailAddress);
  const onlyUnmatched = options.onlyUnmatched ?? false;
  const commRepo = await import("@/modules/communications/communication.repository");
  const [items, total] = await Promise.all([
    commRepo.listEmailsByAddresses(addresses, options.limit, onlyUnmatched),
    commRepo.countEmailsByAddresses(addresses, onlyUnmatched),
  ]);
  return { items, total };
}

// --- Casella ---

/** Righe per pagina della casella. */
export const INBOX_PAGE_SIZE = 30;

/** Oltre questa soglia una sync attiva ma ferma è "in ritardo". */
export const SYNC_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export function syncStatusOf(
  account: Pick<EmailAccountData, "syncEnabled" | "lastSyncAt">,
  now: Date = new Date(),
): EmailSyncStatus {
  if (!account.syncEnabled) return "disabled";
  if (!account.lastSyncAt) return "never";
  return now.getTime() - account.lastSyncAt.getTime() > SYNC_STALE_AFTER_MS
    ? "stale"
    : "ok";
}

/** Anteprima di una riga: testo senza tag né spazi doppi. */
export function emailSnippet(body: string, max = 160): string {
  const text = htmlToPlainText(
    body.replace(/&nbsp;/g, " ").replace(/<br\s*\/?>/gi, " "),
  )
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/**
 * Nome e cognome per il contatto creato da un'email: dal nome dell'header
 * From se c'è, altrimenti dalla parte locale dell'indirizzo
 * (`amministrazione@…` → "Amministrazione").
 */
export function contactNameFrom(
  displayName: string | null,
  address: string,
): { firstName: string; lastName?: string } {
  const source =
    displayName?.trim() ||
    (address.split("@")[0] ?? address).replace(/[._+-]+/g, " ").trim() ||
    address;
  const words = source
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w));
  const [firstName, ...rest] = words;
  return rest.length > 0
    ? { firstName: firstName!, lastName: rest.join(" ") }
    : { firstName: firstName ?? address };
}

type AccountRef = Pick<EmailAccountData, "id" | "emailAddress">;

/**
 * Indirizzo da collegare: il primo esterno che non sia di un collega (per
 * un'email fra colleghi non c'è niente da collegare).
 */
function linkCandidateOf(
  row: Pick<EmailWithMatch, "fromAddress" | "toAddresses">,
  ownAddresses: string[],
): string | null {
  return buildMatchCandidates(row.fromAddress, row.toAddresses, ownAddresses)[0] ?? null;
}

function toListItem(row: EmailWithMatch, accounts: AccountRef[]): EmailListItem {
  const own = accounts.map((a) => a.emailAddress.toLowerCase());
  const from = row.fromAddress?.toLowerCase() ?? "";
  const to = (row.toAddresses?.toLowerCase() ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  const account =
    accounts.find((a) => a.emailAddress.toLowerCase() === from) ??
    accounts.find((a) => to.includes(a.emailAddress.toLowerCase())) ??
    null;
  const external = [from, ...to].filter((a) => a && !own.includes(a));
  return {
    id: row.id,
    direction: row.direction,
    subject: row.subject,
    fromAddress: row.fromAddress,
    fromName: row.fromName,
    toAddresses: row.toAddresses,
    occurredAt: row.occurredAt,
    clientId: row.clientId,
    clientName: row.clientName,
    leadId: row.leadId,
    leadName: row.leadName,
    snippet: emailSnippet(row.body),
    accountId: account?.id ?? null,
    counterpart: external[0] ?? null,
    linkCandidate: linkCandidateOf(row, own),
  };
}

/** La proposta si mostra solo a chi può vedere il cliente o il lead. */
function visibleSuggestion(
  actor: AuthUser,
  suggestion: EntitySuggestion | null,
): EntitySuggestion | null {
  if (!suggestion) return null;
  if (suggestion.kind === "client" && !canReadClients(actor)) return null;
  if (suggestion.kind === "lead" && !canReadLeads(actor)) return null;
  return suggestion;
}

export async function listEmailAccountsOverview(
  actor: AuthUser,
  now: Date = new Date(),
): Promise<EmailAccountOverview[]> {
  requirePermission(canManageEmailAccounts(actor));
  const accounts = await repo.listForUser(actor.id);
  const commRepo = await import("@/modules/communications/communication.repository");
  const counts = await Promise.all(
    accounts.map((a) => commRepo.countEmails({ addresses: [a.emailAddress] })),
  );
  return accounts.map((a, i) => ({
    ...a,
    emailCount: counts[i] ?? 0,
    syncStatus: syncStatusOf(a, now),
  }));
}

/**
 * Pagina della casella dell'utente con i filtri dell'URL. Il corpo delle
 * email resta sul server (arriva con `getEmailDetail` quando se ne apre una):
 * la lista porta solo l'anteprima.
 */
export async function listEmailInbox(
  actor: AuthUser,
  input: unknown,
): Promise<EmailInbox> {
  requirePermission(canManageEmailAccounts(actor));
  const query = emailInboxQuerySchema.parse(input);
  const pageSize = INBOX_PAGE_SIZE;
  const empty: EmailInbox = {
    items: [],
    total: 0,
    page: query.page,
    pageSize,
    unmatchedTotal: 0,
    suggestions: {},
  };

  const accounts = await repo.listForUser(actor.id);
  if (accounts.length === 0) return empty;
  const scoped = accounts.filter((a) => !query.account || a.id === query.account);
  const addresses = (scoped.length > 0 ? scoped : accounts).map((a) => a.emailAddress);
  const ownAddresses = accounts.map((a) => a.emailAddress.toLowerCase());

  const filter = {
    addresses,
    search: query.q,
    direction:
      query.dir === "in"
        ? ("inbound" as const)
        : query.dir === "out"
          ? ("outbound" as const)
          : undefined,
    onlyUnmatched: query.match === "todo",
  };
  const commRepo = await import("@/modules/communications/communication.repository");
  const [rows, total, unmatchedTotal] = await Promise.all([
    commRepo.listEmails(filter, { skip: (query.page - 1) * pageSize, take: pageSize }),
    commRepo.countEmails(filter),
    commRepo.countEmails({ addresses, onlyUnmatched: true }),
  ]);

  // Una proposta per indirizzo, non per riga: più email dallo stesso
  // mittente costano una query sola.
  const { suggestEntityByDomain } = await import("./email-match");
  const candidateById = new Map<string, string>();
  for (const row of rows) {
    if (row.clientId || row.leadId) continue;
    const candidate = linkCandidateOf(row, ownAddresses);
    if (candidate) candidateById.set(row.id, candidate);
  }
  const uniqueCandidates = [...new Set(candidateById.values())];
  const found = await Promise.all(uniqueCandidates.map((c) => suggestEntityByDomain(c)));
  const byCandidate = new Map(uniqueCandidates.map((c, i) => [c, found[i] ?? null]));
  const suggestions: Record<string, EntitySuggestion> = {};
  for (const [id, candidate] of candidateById) {
    const suggestion = visibleSuggestion(actor, byCandidate.get(candidate) ?? null);
    if (suggestion) suggestions[id] = suggestion;
  }

  return {
    items: rows.map((r) => toListItem(r, accounts)),
    total,
    page: query.page,
    pageSize,
    unmatchedTotal,
    suggestions,
  };
}

async function findOwnEmail(
  actor: AuthUser,
  id: string,
): Promise<{ email: EmailWithMatch; accounts: EmailAccountData[] }> {
  const emailId = idSchema.parse(id);
  const accounts = await repo.listForUser(actor.id);
  const commRepo = await import("@/modules/communications/communication.repository");
  const email = await commRepo.findEmailInAddresses(
    emailId,
    accounts.map((a) => a.emailAddress),
  );
  if (!email) throw new NotFoundError("Email non trovata");
  return { email, accounts };
}

/** Email completa, solo se è passata da uno degli account dell'utente. */
export async function getEmailDetail(
  actor: AuthUser,
  id: string,
): Promise<EmailDetail> {
  requirePermission(canManageEmailAccounts(actor));
  const { email, accounts } = await findOwnEmail(actor, id);
  return { ...toListItem(email, accounts), body: email.body };
}

/**
 * Aggiunge `address` ai contatti del cliente o del lead, così le prossime
 * email si abbinano da sole. Solo se l'indirizzo non è già noto (a nessuna
 * entità: non si "ruba" il contatto di un altro) e se l'utente può
 * modificare quell'anagrafica.
 */
async function rememberAddress(
  actor: AuthUser,
  target: { clientId?: string; leadId?: string },
  address: string,
  displayName: string | null,
): Promise<boolean> {
  if (target.clientId ? !canManageClients(actor) : !canManageLeads(actor)) {
    return false;
  }
  const { matchEmailToEntity } = await import("./email-match");
  if (await matchEmailToEntity(address)) return false;

  const contact = { ...contactNameFrom(displayName, address), email: address };
  if (target.clientId) {
    const { addContact } = await import("@/modules/clients/client.service");
    await addContact(actor, { ...contact, clientId: target.clientId });
  } else {
    const { addLeadContact } = await import("@/modules/leads/lead.service");
    await addLeadContact(actor, target.leadId!, contact);
  }
  return true;
}

/**
 * Collega l'email (e le altre ancora senza collegamento della stessa
 * controparte) al cliente o al lead scelto, e ne ricorda l'indirizzo. Senza
 * cliente né lead scollega solo questa email.
 */
async function applyLink(
  actor: AuthUser,
  email: EmailWithMatch,
  accounts: EmailAccountData[],
  target: { clientId?: string; leadId?: string },
  entityName: string | null,
  options: { rememberAddress: boolean } = { rememberAddress: true },
): Promise<LinkEmailResult> {
  const commRepo = await import("@/modules/communications/communication.repository");
  const hasTarget = Boolean(target.clientId || target.leadId);
  const candidate = linkCandidateOf(
    email,
    accounts.map((a) => a.emailAddress.toLowerCase()),
  );

  let contactAdded = false;
  const ids = new Set([email.id]);
  if (hasTarget && candidate) {
    if (options.rememberAddress) {
      contactAdded = await rememberAddress(actor, target, candidate, email.fromName);
    }
    const others = await commRepo.listUnmatchedIdsByCounterpart(
      accounts.map((a) => a.emailAddress),
      candidate,
    );
    for (const id of others) ids.add(id);
  }

  const after = { clientId: target.clientId ?? null, leadId: target.leadId ?? null };
  const linked = await commRepo.setEntity([...ids], after);

  await writeAuditLog({
    ...auditActor(actor),
    action: hasTarget ? "communication.linked" : "communication.unlinked",
    entityType: "Communication",
    entityId: email.id,
    before: { clientId: email.clientId, leadId: email.leadId },
    after: { ...after, linked, contactAdded },
  });

  return { linked, entityName, contactAdded };
}

export async function linkEmail(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<LinkEmailResult> {
  requirePermission(canManageEmailAccounts(actor));
  const data = linkEmailSchema.parse(input);

  let entityName: string | null = null;
  if (data.clientId) {
    requirePermission(canReadClients(actor));
    const { getClient } = await import("@/modules/clients/client.service");
    entityName = (await getClient(actor, data.clientId)).name;
  } else if (data.leadId) {
    requirePermission(canReadLeads(actor));
    const { getLead } = await import("@/modules/leads/lead.service");
    const lead = await getLead(actor, data.leadId);
    entityName = lead.companyName || lead.name;
  }

  const { email, accounts } = await findOwnEmail(actor, id);
  return applyLink(actor, email, accounts, data, entityName);
}

/**
 * Crea un lead dalla controparte dell'email (con il suo indirizzo, così le
 * prossime si abbinano da sole) e ci collega le email ricevute da lì.
 */
export async function createLeadFromEmail(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<LinkEmailResult & { leadId: string }> {
  requirePermission(canManageEmailAccounts(actor));
  requirePermission(canManageLeads(actor), "Non puoi creare lead");
  const data = createLeadFromEmailSchema.parse(input);

  const { email, accounts } = await findOwnEmail(actor, id);
  const candidate = linkCandidateOf(
    email,
    accounts.map((a) => a.emailAddress.toLowerCase()),
  );
  if (!candidate) {
    throw new ValidationError("L'email non ha un indirizzo esterno da collegare");
  }
  // Un indirizzo già di un cliente o di un lead continuerebbe ad abbinarsi a
  // quello (il cliente ha la precedenza): il lead nuovo non riceverebbe mai
  // posta. Si collega l'email a chi ha già l'indirizzo.
  const { matchEmailToEntity } = await import("./email-match");
  if (await matchEmailToEntity(candidate)) {
    throw new ConflictError(
      `${candidate} è già di un cliente o di un lead: collega l'email a quello`,
    );
  }

  const { createLead } = await import("@/modules/leads/lead.service");
  const lead = await createLead(actor, {
    companyName: data.companyName,
    name: data.name,
    email: candidate,
    source: "Email",
  });
  const result = await applyLink(
    actor,
    email,
    accounts,
    { leadId: lead.id },
    lead.companyName || lead.name,
    // L'indirizzo è già l'email del lead appena creato.
    { rememberAddress: false },
  );
  return { ...result, leadId: lead.id };
}

/** Sincronizza tutti gli account dell'utente con la sync attiva. */
export async function syncMyAccounts(
  actor: AuthUser,
): Promise<{ accounts: number; newEmails: number; errors: string[] }> {
  requirePermission(canManageEmailAccounts(actor));
  const accounts = (await repo.listForUser(actor.id)).filter((a) => a.syncEnabled);
  let newEmails = 0;
  const errors: string[] = [];
  for (const account of accounts) {
    const full = await repo.findByIdWithPassword(account.id);
    if (!full) continue;
    try {
      const result = await performSync(full);
      newEmails += result.newEmails;
      errors.push(...result.errors.map((e) => `${account.label}: ${e}`));
    } catch (e) {
      errors.push(`${account.label}: ${e instanceof Error ? e.message : "errore"}`);
    }
  }
  return { accounts: accounts.length, newEmails, errors };
}

export async function retryEmailMatch(
  actor: AuthUser,
  communicationId: string,
): Promise<{ clientId?: string; clientName?: string; leadId?: string } | null> {
  requirePermission(canManageEmailAccounts(actor));

  const commRepo = await import("@/modules/communications/communication.repository");
  const accounts = await repo.listForUser(actor.id);
  // Un'email non abbinata fuori dalle caselle attive dell'attore e' "non trovata".
  const comm = await commRepo.findById(
    communicationId,
    actor.isServiceAccount ? [] : accounts.map((a) => a.emailAddress),
  );
  if (!comm) throw new (await import("@/lib/errors")).NotFoundError("Comunicazione non trovata");
  requirePermission(
    comm.createdById === actor.id || isOwner(actor),
    "Non puoi modificare questa comunicazione",
  );

  const ownAddresses = accounts.map((a) => a.emailAddress.toLowerCase());

  const { buildMatchCandidates, matchEmailAddresses } = await import(
    "./email-match"
  );
  const match = await matchEmailAddresses(
    buildMatchCandidates(comm.fromAddress, comm.toAddresses, ownAddresses),
  );
  if (!match) return null;

  await commRepo.update(communicationId, {
    ...(match.clientId ? { clientId: match.clientId } : {}),
    ...(match.leadId ? { leadId: match.leadId } : {}),
  });

  let clientName: string | undefined;
  if (match.clientId) {
    const { prisma } = await import("@/lib/db");
    const client = await prisma.client.findUnique({
      where: { id: match.clientId },
      select: { name: true },
    });
    clientName = client?.name ?? undefined;
  }

  return { ...match, clientName };
}

export async function retryAllUnmatched(
  actor: AuthUser,
): Promise<{ scanned: number; matched: number }> {
  requirePermission(canManageEmailAccounts(actor));

  const accounts = await repo.listForUser(actor.id);
  if (accounts.length === 0) return { scanned: 0, matched: 0 };

  const ownAddresses = accounts.map((a) => a.emailAddress.toLowerCase());
  const commRepo = await import("@/modules/communications/communication.repository");
  const rows = await commRepo.listUnmatchedEmails(ownAddresses);

  const { buildMatchCandidates, matchEmailAddresses } = await import(
    "./email-match"
  );

  let matched = 0;
  for (const row of rows) {
    const match = await matchEmailAddresses(
      buildMatchCandidates(row.fromAddress, row.toAddresses, ownAddresses),
    );
    if (!match) continue;

    await commRepo.update(row.id, {
      ...(match.clientId ? { clientId: match.clientId } : {}),
      ...(match.leadId ? { leadId: match.leadId } : {}),
    });
    matched++;
  }

  return { scanned: rows.length, matched };
}

type ParsedAddressField =
  | { value: { address?: string }[] }
  | { value: { address?: string }[] }[]
  | undefined;

/** Indirizzi normalizzati a lowercase da un campo `to`/`cc` di mailparser. */
function addressesOf(field: ParsedAddressField): string[] {
  if (!field) return [];
  const objects = Array.isArray(field) ? field : [field];
  return objects
    .flatMap((o) => o.value.map((v) => v.address ?? ""))
    .filter(Boolean)
    .map((a) => a.toLowerCase());
}

async function performSync(
  account: EmailAccountData & { encryptedPassword: string },
): Promise<SyncResult> {
  const startedAt = new Date();
  const password = decrypt(account.encryptedPassword);
  const result: SyncResult = {
    accountId: account.id,
    emailAddress: account.emailAddress,
    newEmails: 0,
    matched: 0,
    unmatched: 0,
    errors: [],
  };

  let client;
  try {
    const { ImapFlow } = await import("imapflow");
    client = new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: true,
      auth: { user: account.emailAddress, pass: password },
      logger: false,
    });
    client.on("error", logImapSocketError);
    await client.connect();
  } catch (e) {
    result.errors.push(`Connessione IMAP fallita: ${e instanceof Error ? e.message : "errore"}`);
    return result;
  }

  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const searchCriteria = account.lastSyncAt
        ? { since: account.lastSyncAt }
        : "1:*";

      const messages = client.fetch(searchCriteria, {
        envelope: true,
        source: true,
        uid: true,
      });

      const { simpleParser } = await import("mailparser");
      const commRepo = await import("@/modules/communications/communication.repository");
      const { buildMatchCandidates, isInternalAddress, matchEmailAddresses } =
        await import("./email-match");

      for await (const msg of messages) {
        try {
          if (!msg.source) continue;
          const parsed = await simpleParser(msg.source as Buffer);

          const fromAddr = (parsed.from?.value?.[0]?.address ?? "").toLowerCase();
          const fromName = parsed.from?.value?.[0]?.name?.trim() || undefined;
          const toAddrs = [
            ...addressesOf(parsed.to),
            ...addressesOf(parsed.cc),
          ].join(", ");
          const subject = parsed.subject ?? "(nessun oggetto)";
          const occurredAt = parsed.date ?? new Date();

          // Senza Message-ID l'id si deriva dal contenuto: ogni copia della
          // stessa mail ottiene lo stesso externalId, indipendente dall'account
          // e dall'UID IMAP (che cambia a ogni reset di UIDVALIDITY).
          const messageId =
            parsed.messageId ??
            `no-mid-${crypto
              .createHash("sha256")
              .update(
                `${fromAddr}|${parsed.date?.toISOString() ?? ""}|${subject}`,
              )
              .digest("hex")}@dedup.local`;

          const existing = await commRepo.findByExternalId(messageId);
          if (existing) continue;

          const isInbound = !(
            fromAddr === account.emailAddress.toLowerCase() ||
            isInternalAddress(fromAddr)
          );
          const direction = isInbound ? "inbound" : "outbound";

          const body = parsed.text ?? (typeof parsed.html === "string" ? parsed.html.replace(/<[^>]+>/g, " ").slice(0, 50000) : "");

          const match = await matchEmailAddresses(
            buildMatchCandidates(fromAddr, toAddrs, [
              account.emailAddress.toLowerCase(),
            ]),
          );

          const created = await commRepo.createIfNew({
            clientId: match?.clientId,
            leadId: match?.leadId,
            kind: "email",
            direction,
            subject,
            body: body.slice(0, 50000),
            occurredAt,
            fromAddress: fromAddr,
            toAddresses: toAddrs,
            externalId: messageId,
            metadata: fromName ? { fromName } : undefined,
            createdById: account.userId,
          });

          // `null` = una sync concorrente l'ha salvata fra il check e la
          // create: non è un errore e non è una mail nuova per questo run.
          if (!created) continue;

          result.newEmails++;
          if (match) result.matched++;
          else result.unmatched++;
        } catch (e) {
          result.errors.push(
            `Email UID ${msg.uid}: ${e instanceof Error ? e.message : "errore"}`,
          );
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }

  if (result.errors.length === 0) {
    await repo.updateLastSync(account.id, startedAt);
  }
  return result;
}
