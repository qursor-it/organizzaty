import { prisma } from "@/lib/db";

export interface EntityMatch {
  clientId?: string;
  leadId?: string;
}

/** Cliente o lead proposto per un'email senza collegamento. */
export interface EntitySuggestion {
  kind: "client" | "lead";
  id: string;
  name: string;
}

/** Domini interni da HUB_INTERNAL_EMAIL_DOMAINS (separati da virgola), letti a ogni chiamata. Senza variabile nessuno. */
function internalDomains(): string[] {
  return (process.env.HUB_INTERNAL_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

/** Un indirizzo del nostro dominio non è mai una controparte da collegare. */
export function isInternalAddress(address: string): boolean {
  const domain = address.toLowerCase().trim().split("@")[1];
  return !!domain && internalDomains().includes(domain);
}

/**
 * Caselle personali: il dominio non dice di che azienda è chi scrive, quindi
 * non si propone un cliente "per dominio" (due clienti su gmail.com non sono
 * la stessa azienda).
 */
const PUBLIC_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "outlook.it",
  "hotmail.com",
  "hotmail.it",
  "live.com",
  "live.it",
  "msn.com",
  "yahoo.com",
  "yahoo.it",
  "icloud.com",
  "me.com",
  "libero.it",
  "virgilio.it",
  "tiscali.it",
  "alice.it",
  "tim.it",
  "fastwebnet.it",
  "email.it",
  "inwind.it",
  "pec.it",
  "legalmail.it",
  "protonmail.com",
  "proton.me",
]);

export function emailDomain(address: string): string | null {
  const domain = address.toLowerCase().trim().split("@")[1];
  return domain ? domain : null;
}

/** Dominio aziendale: né interno né di una casella personale/PEC. */
export function isCompanyDomain(domain: string): boolean {
  return (
    !internalDomains().includes(domain) &&
    !PUBLIC_DOMAINS.has(domain) &&
    !domain.endsWith(".pec.it")
  );
}

/**
 * Indirizzi da provare per il match: mittente + tutti i destinatari,
 * esclusi gli indirizzi degli account dell'utente e quelli interni.
 */
export function buildMatchCandidates(
  fromAddress: string | null | undefined,
  toAddresses: string | null | undefined,
  ownAddresses: string[],
): string[] {
  const own = new Set(ownAddresses.map((a) => a.toLowerCase().trim()));
  const all = [fromAddress ?? "", ...(toAddresses ?? "").split(",")]
    .map((a) => a.toLowerCase().trim())
    .filter(Boolean);
  return [...new Set(all)].filter(
    (a) => !own.has(a) && !isInternalAddress(a),
  );
}

/** Prova i candidati in ordine: vince il primo che trova un'entità. */
export async function matchEmailAddresses(
  candidates: string[],
): Promise<EntityMatch | null> {
  for (const candidate of candidates) {
    const match = await matchEmailToEntity(candidate);
    if (match) return match;
  }
  return null;
}

/**
 * Cerca un indirizzo email tra Client.primaryEmail, ClientContact.email
 * e Lead.email. Restituisce il primo match trovato (priorità: client diretto,
 * poi contatto del client, poi lead).
 */
export async function matchEmailToEntity(
  emailAddress: string,
): Promise<EntityMatch | null> {
  if (!emailAddress) return null;
  const normalized = emailAddress.toLowerCase().trim();

  const client = await prisma.client.findFirst({
    where: {
      primaryEmail: { equals: normalized, mode: "insensitive" },
      deletedAt: null,
    },
    select: { id: true },
  });
  if (client) return { clientId: client.id };

  const contact = await prisma.clientContact.findFirst({
    where: {
      email: { equals: normalized, mode: "insensitive" },
      clientId: { not: null },
      deletedAt: null,
    },
    select: { clientId: true },
  });
  if (contact?.clientId) return { clientId: contact.clientId };

  const lead = await prisma.lead.findFirst({
    where: {
      email: { equals: normalized, mode: "insensitive" },
      deletedAt: null,
    },
    select: { id: true },
  });
  if (lead) return { leadId: lead.id };

  const leadContact = await prisma.clientContact.findFirst({
    where: {
      email: { equals: normalized, mode: "insensitive" },
      leadId: { not: null },
      deletedAt: null,
    },
    select: { leadId: true },
  });
  if (leadContact?.leadId) return { leadId: leadContact.leadId };

  return null;
}

/**
 * Propone il cliente (o il lead aperto) che ha già un indirizzo sullo stesso
 * dominio aziendale di `address`. Solo se il candidato è uno: con più aziende
 * sullo stesso dominio la proposta sarebbe un tiro a indovinare.
 */
export async function suggestEntityByDomain(
  address: string,
): Promise<EntitySuggestion | null> {
  const domain = emailDomain(address);
  if (!domain || !isCompanyDomain(domain)) return null;
  const endsWith = { endsWith: `@${domain}`, mode: "insensitive" as const };

  const [clients, leads, leadContacts] = await Promise.all([
    prisma.client.findMany({
      where: {
        deletedAt: null,
        OR: [
          { primaryEmail: endsWith },
          { contacts: { some: { email: endsWith, deletedAt: null } } },
        ],
      },
      select: { id: true, name: true },
      take: 2,
    }),
    prisma.lead.findMany({
      where: { deletedAt: null, convertedClientId: null, email: endsWith },
      select: { id: true, name: true, companyName: true },
      take: 2,
    }),
    prisma.clientContact.findMany({
      where: { deletedAt: null, leadId: { not: null }, email: endsWith },
      select: { leadId: true },
      take: 2,
    }),
  ]);

  const candidates = new Map<string, EntitySuggestion>();
  for (const c of clients) {
    candidates.set(`client:${c.id}`, { kind: "client", id: c.id, name: c.name });
  }
  for (const l of leads) {
    candidates.set(`lead:${l.id}`, {
      kind: "lead",
      id: l.id,
      name: l.companyName || l.name,
    });
  }
  const extraLeadIds = leadContacts
    .map((c) => c.leadId!)
    .filter((id) => !candidates.has(`lead:${id}`));
  if (candidates.size + new Set(extraLeadIds).size !== 1) return null;
  if (candidates.size === 1) return [...candidates.values()][0]!;

  const lead = await prisma.lead.findFirst({
    where: { id: extraLeadIds[0], deletedAt: null, convertedClientId: null },
    select: { id: true, name: true, companyName: true },
  });
  return lead ? { kind: "lead", id: lead.id, name: lead.companyName || lead.name } : null;
}
