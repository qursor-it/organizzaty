import { Prisma, type InvoicingMode } from "@/generated/prisma/client";
import type { PlatformDbClient } from "@/lib/db";
import { normalizeEmail } from "@/lib/email";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import * as createRepo from "@/modules/platform/organization-create.repository";
import { recordPlatformAudit, type PlatformAuditEntry } from "@/modules/platform/platform-audit";
import { insertTrialSubscription } from "@/modules/subscriptions/subscription.service";

/**
 * Creazione dell'azienda e del suo primo owner da una registrazione confermata (C1). Gira nella
 * transazione di chi chiama (`platformDb`): azienda, impostazioni, prova, utente, profilo, membership,
 * accettazioni dei testi e riga del registro di piattaforma sono tutte insieme o nessuna. Se manca
 * qualcosa lancia e la transazione si annulla.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** L'indirizzo ha gia' un utente o un invito pendente: una persona, una azienda. */
export class RegistrationEmailTakenError extends Error {
  constructor() {
    super("Indirizzo gia' in uso");
    this.name = "RegistrationEmailTakenError";
  }
}

/** Il tetto giornaliero di aziende nuove e' raggiunto. */
export class RegistrationCapReachedError extends Error {
  constructor() {
    super("Tetto giornaliero di registrazioni raggiunto");
    this.name = "RegistrationCapReachedError";
  }
}

/**
 * Lock del tetto, nella forma a due chiavi `pg_advisory_xact_lock(k1, k2)`: uno spazio di chiavi diverso da quello
 * dell'email (`lockEmail` usa la forma a una chiave), quindi nessuna collisione possibile. Ordine dei lock, sempre
 * lo stesso per non andare in stallo: prima il lock dell'email (condiviso con la creazione dal pannello), poi questo.
 */
async function lockDailyCap(tx: PlatformDbClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('registration-daily-cap'), 1)`;
}

/**
 * Le aziende nate dalla registrazione nelle ultime 24 ore hanno raggiunto il tetto? E' l'unica definizione del tetto:
 * la usa la transazione di creazione (col lock, e' il controllo vero) e il controllo in sola lettura prima di bcrypt.
 * `now` e' l'orologio dell'app e `createdAt` quello del database: uno scarto di qualche secondo e' trascurabile su 24 ore.
 */
export async function isDailyCapReached(db: PlatformDbClient, dailyCap: number, now: Date): Promise<boolean> {
  const recent = await db.organization.count({
    where: { signupSource: "self_registration", createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
  });
  return recent >= dailyCap;
}

/**
 * Segnale giornaliero di piattaforma: una riga nel registro di piattaforma e un avviso in console, al piu' una volta
 * al giorno (chiave del rate limit col giorno UTC), senza email ne' nomi. Se la riga non si scrive la chiave si libera,
 * cosi' il prossimo tentativo riprova. Best effort: un errore qui non cambia l'esito per chi si registra.
 */
async function noteDailySignal(signal: { keyPrefix: string; action: PlatformAuditEntry["action"]; warning: string }, now: Date): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const key = `${signal.keyPrefix}:${day}`;
  try {
    if (!(await rateLimit(key, 1, DAY_MS)).ok) return;
    try {
      await recordPlatformAudit({
        actor: null,
        action: signal.action,
        entityType: "PlatformSettings",
        entityId: "platform",
        after: { day },
      });
    } catch (error) {
      await rateLimitReset(key).catch(() => {});
      throw error;
    }
    console.warn(signal.warning);
  } catch (error) {
    console.error("[registration] segnale non scritto:", error instanceof Error ? error.name : "errore");
  }
}

/**
 * Segnale del tetto raggiunto: una riga `registration.cap_reached` nel registro di piattaforma e un avviso in console,
 * al piu' una volta al giorno. Si chiama DOPO il rollback della transazione che e' uscita con
 * `RegistrationCapReachedError`, fuori da essa: dentro, la riga sparirebbe con l'annullamento.
 */
export function noteRegistrationCapReached(now: Date = new Date()): Promise<void> {
  return noteDailySignal(
    {
      keyPrefix: "registration-cap-logged",
      action: "registration.cap_reached",
      warning: "[registration] tetto giornaliero di aziende nuove raggiunto: nuove registrazioni rifiutate finche' le aziende delle ultime 24 ore restano oltre il tetto",
    },
    now,
  );
}

/**
 * Segnale del contatore globale delle richieste esaurito: `registration.requests_cap_reached`, stessa forma e
 * stesso limite di una volta al giorno. Alle persone la risposta resta neutra: il segnale serve a chi gestisce.
 */
export function noteRegistrationRequestsCapReached(now: Date = new Date()): Promise<void> {
  return noteDailySignal(
    {
      keyPrefix: "registration-requests-cap-logged",
      action: "registration.requests_cap_reached",
      warning: "[registration] contatore giornaliero delle richieste di registrazione esaurito: nuove richieste ignorate fino alla fine della finestra di 24 ore",
    },
    now,
  );
}

export interface SelfRegisteredAccountInput {
  name: string;
  email: string;
  /** `null`: l'account nasce senza password e ne sceglie una da "Password dimenticata". */
  passwordHash: string | null;
  organizationName: string;
  invoicingMode: InvoicingMode;
  legal: { terms: string; privacy: string; acceptedAt: Date; source: string };
  now: Date;
}

export async function createSelfRegisteredAccount(
  tx: PlatformDbClient,
  input: SelfRegisteredAccountInput,
): Promise<{ userId: string; organizationId: string }> {
  const email = normalizeEmail(input.email);
  // 1. Lock dell'email (stessa chiave della creazione dal pannello), 2. lock del tetto: mai al contrario.
  await createRepo.lockEmail(tx, email);
  if (await createRepo.emailHasAccount(tx, email)) throw new RegistrationEmailTakenError();
  if (await hasLivePendingInvitation(tx, email, input.now)) throw new RegistrationEmailTakenError();

  await lockDailyCap(tx);
  const settings = await createRepo.findSettings(tx);
  if (!settings) throw new Error("Riga PlatformSettings mancante");
  if (await isDailyCapReached(tx, settings.registrationDailyCap, input.now)) throw new RegistrationCapReachedError();

  const organization = await createRepo.insertOrganization(tx, {
    name: input.organizationName,
    invoicingMode: input.invoicingMode,
    now: input.now,
    signupSource: "self_registration",
  });
  await insertTrialSubscription(organization.id, undefined, input.now, tx);

  let userId: string;
  try {
    const user = await tx.user.create({
      data: {
        name: input.name,
        email,
        passwordHash: input.passwordHash,
        profile: { create: {} },
        memberships: {
          create: { organizationId: organization.id, role: "owner", invoiceCurrentYear: input.now.getFullYear() },
        },
      },
      select: { id: true },
    });
    userId = user.id;
  } catch (error) {
    // Un'accettazione di invito per lo stesso indirizzo, non ancora visibile qui, ha preso l'email prima di noi.
    // Solo se il vincolo violato e' quello dell'email: un altro P2002 e' un guasto vero e si rilancia.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      JSON.stringify(error.meta ?? {}).toLowerCase().includes("email")
    ) {
      throw new RegistrationEmailTakenError();
    }
    throw error;
  }
  await tx.legalAcceptance.createMany({
    data: [
      { userId, document: "terms", version: input.legal.terms, acceptedAt: input.legal.acceptedAt, source: input.legal.source },
      { userId, document: "privacy", version: input.legal.privacy, acceptedAt: input.legal.acceptedAt, source: input.legal.source },
    ],
  });

  // Azione di sistema: nessun amministratore agisce, quindi attore e email dell'attore sono nulli.
  await recordPlatformAudit(
    {
      actor: null,
      action: "organization.self_registered",
      organizationId: organization.id,
      entityType: "Organization",
      entityId: organization.id,
      after: { source: "self_registration", email, organizationName: organization.name },
    },
    tx,
  );
  return { userId, organizationId: organization.id };
}

/** Un invito `pending` non scaduto per questo indirizzo, in qualunque azienda (della piattaforma o interno). */
async function hasLivePendingInvitation(tx: PlatformDbClient, email: string, now: Date): Promise<boolean> {
  const row = await tx.invitation.findFirst({
    where: { email, status: "pending", expiresAt: { gt: now } },
    select: { id: true },
  });
  return row !== null;
}
