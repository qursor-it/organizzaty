import { Prisma, type Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import { ConflictError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";

/**
 * Utenti fuori dal contesto d'azienda: solo `platformDb`. `User` e' una tabella della persona e
 * l'unicita' dell'email e' globale, quindi i controlli e la creazione non passano dal client app
 * (la policy di sola lettura su `User` del task 11 lo chiuderebbe). Le righe d'azienda che nascono
 * (`Membership`) portano `organizationId` esplicita: con `hub_platform` il default della colonna
 * (il contesto) non c'e'. Il controllo dei posti e i permessi restano nel service, prima della scrittura.
 */

/** Id dell'account con questa email (forma canonica, ricerca esatta), anche disattivato o eliminato. */
export async function findAccountIdByEmail(email: string): Promise<string | null> {
  const row = await platformDb.user.findUnique({ where: { email: normalizeEmail(email) }, select: { id: true } });
  return row?.id ?? null;
}

/**
 * Utente per email col solo necessario a decidere se e' gia' il service account: non eliminato,
 * in qualunque azienda (il service account ha l'email dell'azienda, quindi l'esito e' suo).
 */
export async function findServiceAccountCandidate(
  email: string,
): Promise<{ id: string; isServiceAccount: boolean } | null> {
  return platformDb.user.findFirst({
    where: { email: normalizeEmail(email), deletedAt: null },
    select: { id: true, isServiceAccount: true },
  });
}

/**
 * Crea utente, profilo e membership nell'azienda indicata, in un colpo solo (la `create` annidata
 * e' atomica). `passwordHash` nullo = account senza password (service account, o utente nato in passato con Google).
 *
 * Nessun lock sull'email: l'indice unico di `User.email` serializza gia' due creazioni insieme
 * (di registrazione, invito o creazione diretta), la seconda riceve un `P2002` che qui diventa
 * un conflitto. L'accettazione dell'invito, se perde la corsa, annulla la sua transazione (invito
 * compreso) e risponde `email_taken`.
 */
export async function createMemberUser(input: {
  organizationId: string;
  name: string;
  email: string;
  passwordHash: string | null;
  role: Role;
  isServiceAccount?: boolean;
  invoiceCurrentYear: number;
}): Promise<{ id: string }> {
  try {
    return await platformDb.user.create({
      data: {
        name: input.name,
        email: normalizeEmail(input.email),
        passwordHash: input.passwordHash,
        isServiceAccount: input.isServiceAccount ?? false,
        profile: { create: {} },
        memberships: {
          create: {
            organizationId: input.organizationId,
            role: input.role,
            invoiceCurrentYear: input.invoiceCurrentYear,
          },
        },
      },
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("Email già registrata");
    }
    throw error;
  }
}

/** Risposta data quando il tetto e' superato: non dice che l'indirizzo ha un account. */
export const EMAIL_PROBE_VAGUE_MESSAGE = "Non è possibile usare questo indirizzo";

/** Risposte chiare sull'esistenza di un account, al giorno e per azienda (M5). */
export const EMAIL_PROBE_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * M5: conta una risposta che rivela che un indirizzo ha un account. Fino a `EMAIL_PROBE_LIMIT`
 * al giorno per azienda `detail` e' vero (messaggio chiaro); oltre e' falso (messaggio vago) e nel
 * registro dell'azienda in contesto resta `user.email_probe_limited`, senza l'indirizzo, una sola
 * volta per finestra (seconda chiave `email-probe-logged:<azienda>`, limite 1 in 24 ore).
 * `organizationId` fa la chiave del limite e DEVE essere l'azienda del contesto in cui si scrive il
 * registro (`writeAuditLog` usa quella): i chiamanti passano `currentOrganizationId()`.
 */
export async function noteEmailProbe(organizationId: string, actorId: string): Promise<{ detail: boolean }> {
  const result = await rateLimit(`email-probe:${organizationId}`, EMAIL_PROBE_LIMIT, DAY_MS);
  if (result.ok) return { detail: true };
  const first = await rateLimit(`email-probe-logged:${organizationId}`, 1, DAY_MS);
  if (first.ok) await writeAuditLog({
    userId: actorId,
    action: "user.email_probe_limited",
    entityType: "User",
    entityId: actorId,
  });
  return { detail: false };
}
