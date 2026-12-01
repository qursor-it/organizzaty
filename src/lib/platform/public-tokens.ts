import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";

/**
 * Le pagine e le API pubbliche (`/s/<token>`, `/call/<token>`) non hanno un
 * utente: l'azienda è quella della riga del token. Si legge con il client di
 * piattaforma, poi tutto il resto gira dentro quell'azienda. Un token che non
 * esiste dà null, e il chiamante risponde come oggi (404).
 */
export async function organizationOfFileShareToken(token: string): Promise<string | null> {
  const share = await platformDb.fileShare.findFirst({
    where: { publicToken: token, deletedAt: null },
    select: { organizationId: true },
  });
  return share?.organizationId ?? null;
}

export async function organizationOfCallProposalToken(token: string): Promise<string | null> {
  const proposal = await platformDb.callProposal.findFirst({
    where: { publicToken: token, deletedAt: null },
    select: { organizationId: true },
  });
  return proposal?.organizationId ?? null;
}

/**
 * Esegue `fn` nell'azienda del token, o `notFound()` del chiamante se il token non c'è **o se
 * l'azienda non e' scrivibile** (prova finita, sospesa, in cancellazione): un'azienda bloccata non
 * serve piu' file ne' prenotazioni, in lettura come in scrittura, e a chi ha il link non si dice
 * perche' (stessa risposta di un link che non esiste, senza distinguere i due casi).
 */
export async function withPublicTokenOrganization<T>(
  kind: "fileShare" | "callProposal",
  token: string,
  fn: () => Promise<T>,
  notFound: () => T | Promise<T>,
): Promise<T> {
  const organizationId =
    kind === "fileShare" ? await organizationOfFileShareToken(token) : await organizationOfCallProposalToken(token);
  if (!organizationId) return notFound();
  if (!(await getEntitlements(organizationId)).writable) return notFound();
  return withOrganization(organizationId, fn);
}
