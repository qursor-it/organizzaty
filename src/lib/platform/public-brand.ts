import { platformDb } from "@/lib/db";

/**
 * Le pagine senza utente né token (login, titolo della pagina) mostrano il brand dell'azienda se nel database ce n'è una sola,
 * come prima della multi-azienda; con più aziende non c'è un brand giusto e
 * si mostra il prodotto (null: lo decide il chiamante).
 */
export async function anonymousBrandOrganizationId(): Promise<string | null> {
  const organizations = await platformDb.organization.findMany({
    where: { deletedAt: null },
    select: { id: true },
    take: 2,
  });
  return organizations.length === 1 ? organizations[0].id : null;
}
