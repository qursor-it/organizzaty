import { platformDb, type PlatformDbClient } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { RateLimitedError } from "@/lib/errors";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { withOrganization } from "@/lib/organization-context";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { createHash, timingSafeEqual } from "node:crypto";
import { setupSchema } from "./setup.schema";

/**
 * Primo avvio di un'installazione self-hosted: crea il primo utente (owner dell'azienda di default e
 * amministratore di piattaforma). Deve essere impossibile usarlo su un'installazione che ha gia' utenti:
 * il controllo vero sta dentro la transazione, dopo un lock advisory, perche' due richieste insieme
 * non devono poter creare due amministratori.
 */

const HOUR_MS = 60 * 60 * 1000;
const SETUP_IP_LIMIT = 10;

/** Il primo avvio e' gia' stato fatto: l'installazione ha gia' un utente. */
export class SetupAlreadyDoneError extends Error {
  constructor() {
    super("Primo avvio gia' completato");
    this.name = "SetupAlreadyDoneError";
  }
}

/** Il codice di configurazione e' sbagliato o mancante. */
export class SetupTokenError extends Error {
  constructor() {
    super("Codice di configurazione non valido");
    this.name = "SetupTokenError";
  }
}

function configuredToken(): string {
  return process.env.HUB_SETUP_TOKEN?.trim() ?? "";
}

/** Su un'installazione esposta il primo avvio richiede il codice HUB_SETUP_TOKEN: senza, il primo che arriva diventa amministratore. */
export function setupTokenRequired(): boolean {
  return configuredToken() !== "";
}

/** Confronto a tempo costante (come il segreto del cron). Vero anche se nessun codice e' configurato. */
export function checkSetupToken(given: string): boolean {
  const expected = configuredToken();
  if (expected === "") return true;
  const a = createHash("sha256").update(given.trim()).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Lock di tutto il primo avvio (forma a due chiavi, come `lockDailyCap`: nessuna collisione con i lock a una chiave). */
async function lockSetup(tx: PlatformDbClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('first-run-setup'), 1)`;
}

/** Hosting di Qursor: il primo avvio non esiste. Si legge l'ambiente direttamente, come difesa in piu'. */
function isHosted(): boolean {
  return process.env.ORGANIZZATY_HOSTED === "true";
}

/**
 * Serve il primo avvio? Vero solo se non c'e' nessun utente, con o senza password (un utente creato in passato con Google
 * non ha password ma e' una persona). Il service account (account macchina) non conta: si riconosce dal
 * flag `isServiceAccount`, non dall'email. Nell'hosting e' sempre falso, senza interrogare il database.
 */
export async function needsSetup(client: PlatformDbClient = platformDb): Promise<boolean> {
  if (isHosted()) return false;
  const row = await client.user.findFirst({
    where: { isServiceAccount: false },
    select: { id: true },
  });
  return row === null;
}

export async function performFirstSetup(input: unknown, ctx: { ip: string; token?: string }): Promise<{ userId: string }> {
  if (isHosted()) throw new SetupAlreadyDoneError();
  const limit = await rateLimit(`setup:ip:${ctx.ip}`, SETUP_IP_LIMIT, HOUR_MS);
  if (!limit.ok) throw new RateLimitedError(undefined, limit.retryAfterMs);
  // Dopo il rate limit: i tentativi con il codice sbagliato vengono contati.
  if (!checkSetupToken(ctx.token ?? "")) throw new SetupTokenError();

  const data = setupSchema.parse(input);
  // bcrypt fuori dalla transazione: non deve tenere il lock ne' sforare il timeout.
  const passwordHash = await hashPassword(data.password);

  // eslint-disable-next-line no-restricted-syntax -- platformDb: nessuna azienda da impostare
  const userId = await platformDb.$transaction(async (tx) => {
    await lockSetup(tx);
    if (!(await needsSetup(tx))) throw new SetupAlreadyDoneError();

    const user = await tx.user.create({
      data: {
        name: data.name,
        email: data.email,
        passwordHash,
        profile: { create: {} },
        memberships: {
          create: {
            organizationId: DEFAULT_ORGANIZATION_ID,
            role: "owner",
            invoiceCurrentYear: new Date().getFullYear(),
          },
        },
      },
      select: { id: true },
    });
    await tx.platformAdmin.create({ data: { userId: user.id, grantedBy: "setup" } });
    await tx.organization.update({ where: { id: DEFAULT_ORGANIZATION_ID }, data: { name: data.organizationName } });
    await tx.organizationSettings.updateMany({
      where: { organizationId: DEFAULT_ORGANIZATION_ID },
      data: { brandName: data.organizationName },
    });
    return user.id;
  });

  // Best effort: il primo avvio e' completato, un audit non scritto non deve diventare un errore per l'utente.
  try {
    await withOrganization(DEFAULT_ORGANIZATION_ID, () =>
      writeAuditLog({
        userId,
        action: "user.created",
        entityType: "User",
        entityId: userId,
        after: { email: data.email, role: "owner", source: "first_run_setup" },
        channel: "ui",
        ipAddress: ctx.ip,
      }),
    );
  } catch (error) {
    console.error("[setup] audit non scritto:", error);
  }
  return { userId };
}
