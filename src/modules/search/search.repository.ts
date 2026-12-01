import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { currentOrganizationId } from "@/lib/organization-context";
import { htmlToPlainText } from "@/lib/pdf/html-to-text";

export interface SearchHit {
  id: string;
  label: string;
  sublabel?: string;
}

const insensitive = (q: string) => ({ contains: q, mode: "insensitive" as const });

export async function searchClients(q: string, limit: number): Promise<SearchHit[]> {
  const rows = await prisma.client.findMany({
    where: {
      deletedAt: null,
      OR: [
        { name: insensitive(q) },
        { primaryEmail: insensitive(q) },
        { vatNumber: insensitive(q) },
      ],
    },
    select: { id: true, name: true, primaryEmail: true },
    take: limit,
    orderBy: { name: "asc" },
  });
  return rows.map((c) => ({ id: c.id, label: c.name, sublabel: c.primaryEmail ?? undefined }));
}

export async function searchLeads(q: string, limit: number): Promise<SearchHit[]> {
  const rows = await prisma.lead.findMany({
    where: {
      deletedAt: null,
      OR: [
        { name: insensitive(q) },
        { companyName: insensitive(q) },
        { email: insensitive(q) },
      ],
    },
    select: { id: true, name: true, companyName: true },
    take: limit,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((l) => ({ id: l.id, label: l.name, sublabel: l.companyName ?? undefined }));
}

export async function searchProjects(q: string, limit: number): Promise<SearchHit[]> {
  const rows = await prisma.project.findMany({
    where: {
      deletedAt: null,
      OR: [{ name: insensitive(q) }, { description: insensitive(q) }],
    },
    select: { id: true, name: true },
    take: limit,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((p) => ({ id: p.id, label: p.name }));
}

export async function searchQuotes(q: string, limit: number): Promise<SearchHit[]> {
  const rows = await prisma.quote.findMany({
    where: {
      deletedAt: null,
      OR: [{ number: insensitive(q) }, { title: insensitive(q) }],
    },
    select: { id: true, number: true, title: true },
    take: limit,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((qt) => ({ id: qt.id, label: qt.number, sublabel: qt.title ?? undefined }));
}

export async function searchInvoices(q: string, limit: number): Promise<SearchHit[]> {
  const rows = await prisma.invoice.findMany({
    where: { deletedAt: null, number: insensitive(q) },
    select: { id: true, number: true },
    take: limit,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((inv) => ({ id: inv.id, label: inv.number }));
}

/**
 * Ricerca full-text (italiano) sulle comunicazioni, deduplicata per cliente:
 * un hit per cliente (la comunicazione meglio classificata). L'id è il
 * clientId, così il risultato linka alla scheda del cliente.
 */
export async function searchCommunications(
  q: string,
  limit: number,
): Promise<SearchHit[]> {
  const organizationId = await currentOrganizationId();
  const rows = await prisma.$queryRaw<
    { clientId: string; subject: string | null; body: string; clientName: string }[]
  >(Prisma.sql`
    SELECT DISTINCT ON ("Communication"."clientId")
      "Communication"."clientId" AS "clientId",
      "Communication"."subject" AS "subject",
      "Communication"."body" AS "body",
      "Client"."name" AS "clientName"
    FROM "Communication"
    JOIN "Client" ON "Client"."id" = "Communication"."clientId"
    WHERE "Communication"."organizationId" = ${organizationId}
      AND "Client"."organizationId" = ${organizationId}
      AND "Communication"."deletedAt" IS NULL
      AND "Client"."deletedAt" IS NULL
      AND "Communication"."searchVector" @@ plainto_tsquery('italian', ${q})
    ORDER BY "Communication"."clientId",
             ts_rank("Communication"."searchVector", plainto_tsquery('italian', ${q})) DESC
    LIMIT ${limit}
  `);
  return rows.map((r) => {
    // "body" può contenere HTML (editor rich-text collaborativo): per
    // un'anteprima leggibile nei risultati di ricerca lo riduciamo a plain
    // text con lo stesso helper usato per il PDF preventivo, invece di
    // affettare l'HTML grezzo (che mostrerebbe i tag).
    const preview = htmlToPlainText(r.body).slice(0, 60);
    return {
      id: r.clientId,
      label: r.subject ?? `${preview}…`,
      sublabel: r.clientName,
    };
  });
}
