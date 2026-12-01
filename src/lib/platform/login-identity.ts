import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";

/**
 * Chi sta entrando, cercato per email: serve al login (credenziali). Al login non c'e' ancora
 * un'azienda, e `User` e' esente dall'estensione ma le sue relazioni d'azienda
 * (`memberships`) con la RLS accesa tornano vuote senza errore: col client app
 * nessuno riuscirebbe piu' ad entrare. Per questo gira su `platformDb`.
 * L'email si cerca esatta sulla forma canonica (`normalizeEmail`), non con un confronto senza maiuscole.
 * Nei callback di NextAuth mai `prisma`, solo `platformDb`: una lettura di `User` con
 * `prisma` risolve l'azienda dalla richiesta, cioe' `auth()`, che richiamerebbe se stesso.
 */
export async function findLoginIdentityByEmail(email: string) {
  const row = await platformDb.user.findUnique({
    where: { email: normalizeEmail(email) },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      deletedAt: true,
      passwordHash: true,
      // Al login non c'è ancora un'azienda: vale la membership più vecchia.
      memberships: { orderBy: { createdAt: "asc" }, take: 1, select: { role: true, organizationId: true } },
    },
  });
  if (!row) return null;
  const { memberships, ...rest } = row;
  return { ...rest, role: memberships[0]?.role ?? null, organizationId: memberships[0]?.organizationId ?? null };
}

/** Come `findLoginIdentityByEmail`, per id: il secondo passo del login ricostruisce l'utente dal database. */
export async function findLoginIdentityById(id: string) {
  const row = await platformDb.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      deletedAt: true,
      memberships: { orderBy: { createdAt: "asc" }, take: 1, select: { role: true, organizationId: true } },
    },
  });
  if (!row) return null;
  const { memberships, ...rest } = row;
  return { ...rest, role: memberships[0]?.role ?? null, organizationId: memberships[0]?.organizationId ?? null };
}
