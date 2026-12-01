import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hasFeature } from "@/lib/edition";
import { ConflictError } from "@/lib/errors";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";
// eslint-disable-next-line no-restricted-syntax -- unico file ammesso: le due scritture d'audit di ingresso e uscita (docs/SECURITY.md)
import { withOrganization, withSupportAuditExemption } from "@/lib/organization-context";
import { recordAudit, writeAuditLog } from "@/modules/audit/audit.service";
import { recordPlatformAudit, writePlatformAudit } from "@/modules/platform/platform-audit";
import { SUPPORT_COOKIE_GRACE_SECONDS, SUPPORT_SESSION_MAX_MS } from "./support.constants";
import { signSupportCookie, type SupportCookiePayload } from "./support.cookie";
import { findActiveGrant, isSupportEnabledFor } from "./support.platform.repository";
import { findOperator, findOrganizationName, hasSessionEnd, touchLastEntry } from "./support.session.repository";
import { mailOwners } from "./support.service";
import { supportSecret } from "./support.session";

/**
 * Ingresso e uscita della sessione di supporto: le righe di registro e le email. Le scritture
 * del registro del cliente girano in un contesto esplicito (`withOrganization`), mai dentro
 * la richiesta di supporto, che e' in sola lettura.
 */

/** Il motivo dell'ingresso: un ticket o la richiesta del cliente, in poche parole. */
export const supportReasonSchema = z
  .string()
  .trim()
  .min(5, "Scrivi il motivo dell'ingresso (almeno 5 caratteri)")
  .max(300, "Il motivo è troppo lungo (massimo 300 caratteri)");

export interface StartedSupportSession {
  /** Il valore del cookie `hub_support`. */
  cookie: string;
  /** Durata del cookie in secondi: `exp` piu' un margine, cosi' la richiesta dopo la scadenza scrive la fine. */
  maxAgeSeconds: number;
  grantId: string;
}

/**
 * Ingresso in sola lettura. L'amministratore viene da `requirePlatformAdmin()` (chi chiama), qui si
 * ricontrolla il consenso. Senza consenso vivo non nasce niente. Scrive `support.session_started`
 * nel registro del cliente (con il motivo e il nome dell'operatore) e in `PlatformAuditLog`, e se
 * una delle due righe non si scrive l'ingresso e' rifiutato. Poi `lastEntryAt` e l'email a tutti
 * gli owner (dopo il commit, dalla coda). Il cookie scade al minimo tra il consenso e 8 ore.
 */
export async function startSupportSession(
  admin: PlatformAdminActor,
  input: { organizationId: string; reason: string },
): Promise<StartedSupportSession> {
  if (!hasFeature("supportAccess")) throw new ConflictError("L'accesso del supporto non esiste in questa edizione");
  const reason = supportReasonSchema.parse(input.reason);
  const secret = supportSecret();
  if (!secret) throw new Error("AUTH_SECRET (o NEXTAUTH_SECRET) non configurato");
  const now = new Date();
  if (!(await isSupportEnabledFor(input.organizationId))) throw new ConflictError("L'accesso del supporto è spento per questa azienda");
  const grant = await findActiveGrant(input.organizationId, now);
  if (!grant) throw new ConflictError("Questa azienda non ha concesso l'accesso del supporto, o il consenso è scaduto");
  const organizationName = await findOrganizationName(input.organizationId);
  if (organizationName === null) throw new ConflictError("Azienda non trovata");

  const sid = randomUUID();
  const exp = Math.min(grant.expiresAt.getTime(), now.getTime() + SUPPORT_SESSION_MAX_MS);
  await withOrganization(input.organizationId, () =>
    // eslint-disable-next-line no-restricted-syntax -- uso ammesso: scrittura d'audit di ingresso (docs/SECURITY.md)
    withSupportAuditExemption(() =>
    recordAudit(
      {
        // Nessun userId: l'operatore e' dell'azienda della piattaforma, non del cliente, e una riga con il suo id
        // porterebbe il suo User (nome, email, ultimo accesso) nell'archivio del cliente. Il nome sta in `after`.
        userId: null,
        action: "support.session_started",
        entityType: "SupportAccessGrant",
        entityId: grant.id,
        after: { sid, reason, operatorName: admin.name, expiresAt: new Date(exp).toISOString() },
        channel: "support",
      },
      prisma,
    ),
    ),
  );
  await recordPlatformAudit({
    actor: admin,
    action: "support.session_started",
    organizationId: input.organizationId,
    entityType: "SupportAccessGrant",
    entityId: grant.id,
    reason,
    after: { sid },
  });
  await touchLastEntry(grant.id, now);
  await mailOwners(input.organizationId, "entered", admin.name, new Date(exp), reason);

  const cookie = signSupportCookie(
    { adminId: admin.id, organizationId: input.organizationId, grantId: grant.id, sid, exp },
    secret,
  );
  return { cookie, maxAgeSeconds: Math.max(1, Math.floor((exp - now.getTime()) / 1000)) + SUPPORT_COOKIE_GRACE_SECONDS, grantId: grant.id };
}

const MAX_ENDED = 5_000;
const endedSessions = new Set<string>();

/**
 * Scrive la fine di una sessione nei due registri, una volta sola per sessione (`sid`): vale per
 * l'uscita con il pulsante e per quella automatica (scadenza, revoca, perdita del flag).
 * Best effort: non fa mai fallire la richiesta.
 */
export async function recordSessionEnd(payload: SupportCookiePayload, reason: string): Promise<void> {
  if (endedSessions.has(payload.sid)) return;
  if (endedSessions.size >= MAX_ENDED) endedSessions.clear();
  endedSessions.add(payload.sid);
  try {
    if (await hasSessionEnd(payload.organizationId, payload.grantId, payload.sid)) return;
    const admin = await findOperator(payload.adminId);
    const after = { sid: payload.sid, reason, operatorName: admin?.name ?? null };
    await withOrganization(payload.organizationId, () =>
      // eslint-disable-next-line no-restricted-syntax -- uso ammesso: scrittura d'audit di uscita (docs/SECURITY.md)
      withSupportAuditExemption(() =>
      writeAuditLog({
        userId: null, // vedi l'ingresso: l'operatore non entra nell'archivio del cliente
        action: "support.session_ended",
        entityType: "SupportAccessGrant",
        entityId: payload.grantId,
        after,
        channel: "support",
      }),
      ),
    );
    await writePlatformAudit({
      actor: admin ? ({ id: admin.id, email: admin.email, name: admin.name } as PlatformAdminActor) : null,
      action: "support.session_ended",
      organizationId: payload.organizationId,
      entityType: "SupportAccessGrant",
      entityId: payload.grantId,
      reason,
      after: { sid: payload.sid },
    });
  } catch (error) {
    console.error("[support] fine della sessione non registrata:", error instanceof Error ? error.name : "errore");
  }
}

/** Solo per i test. */
export function clearEndedSessions(): void {
  endedSessions.clear();
}
