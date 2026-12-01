/**
 * Dati fissi della suite E2E e loro semina sul database di sviluppo.
 *
 * Gli E2E girano sullo STESSO PostgreSQL dello sviluppo (vedi docs/TESTING.md):
 * non si azzera niente, si semina per id con un upsert. Gli id sono costanti e
 * riconoscibili (`e2e-…`), così due esecuzioni di fila non moltiplicano
 * clienti e clausole e chi guarda il database capisce da dove arrivano.
 *
 * Il preventivo, invece, lo crea il test dall'interfaccia: è il flusso sotto
 * esame. Il suo numero viene dal contatore globale, quindi ogni esecuzione ne
 * lascia uno nuovo — è voluto, evita la collisione sull'unique del numero.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Client } from "pg";

/** Radice del progetto: questo file sta in `e2e/`. */
const ROOT = path.join(__dirname, "..");

/** Sessione riusata da tutti i test (vedi `auth.setup.ts`). */
export const STORAGE_STATE = path.join(__dirname, ".auth", "owner.json");

/**
 * Utente della suite. Owner, così i permessi non sono mai la variabile sotto
 * esame: la matrice ruolo × azione è già coperta dagli unit test.
 *
 * La password è di sviluppo e vive su un database locale; `E2E_PASSWORD` la
 * sovrascrive dove serve (CI con database condiviso).
 */
export const E2E_OWNER = {
  id: "e2e-owner",
  name: "Owner E2E",
  email: process.env.E2E_EMAIL ?? "e2e@qursor.local",
  password: process.env.E2E_PASSWORD ?? "e2e-hub-2026!",
};

/** Cliente destinatario del preventivo. */
export const E2E_CLIENT = {
  id: "e2e-client",
  name: "Cliente E2E Srl",
};

/** Voce di libreria da inserire nel documento e poi ritoccare sul preventivo. */
export const E2E_CLAUSE_TEMPLATE = {
  id: "e2e-clause-pagamenti",
  title: "Modalità di pagamento E2E",
  bodyHtml:
    "<p>30% alla firma, 40% a metà progetto, 30% alla consegna finale.</p>",
};

/**
 * Semina utente, cliente e clausola di libreria.
 *
 * L'utente passa da `scripts/seed-admin.mjs` invece che da una INSERT qui: è
 * lo script che sa come si scrive una password (bcrypt) e crea anche il
 * `UserProfile`. Il resto è SQL diretto — `pg` invece di Prisma perché al
 * setup non serve il dominio, servono tre righe.
 */
export async function seedE2EData(): Promise<void> {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "seed-admin.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      HUB_SEED_ADMIN_DEV: "true",
      HUB_SEED_ADMIN_ID: E2E_OWNER.id,
      HUB_SEED_ADMIN_NAME: E2E_OWNER.name,
      HUB_SEED_ADMIN_EMAIL: E2E_OWNER.email,
      HUB_SEED_ADMIN_PASSWORD: E2E_OWNER.password,
    },
  });

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL non impostata: E2E non eseguibili.");

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    // Il rate limit vive nel database (RateLimitBucket) e persiste tra un'esecuzione e l'altra:
    // senza svuotarlo, dopo qualche giro il login risponde "Troppi tentativi di accesso".
    await db.query(`delete from "RateLimitBucket"`);

    // Il cliente ha anagrafica completa: l'intestazione del documento la
    // stampa, e un documento senza indirizzo proverebbe meno di quanto serve.
    await db.query(
      `
        insert into "Client"
          ("id", "organizationId", "name", "type", "status", "vatNumber", "addressLine1",
           "city", "postalCode", "province", "country", "createdAt", "updatedAt")
        values ($1, 'default-organization', $2, 'company', 'active', 'IT01234567890',
                'Via della Prova 1', 'Bologna', '40100', 'BO', 'IT', now(), now())
        on conflict ("id") do update set
          "name" = excluded."name",
          "deletedAt" = null,
          "updatedAt" = now()
      `,
      [E2E_CLIENT.id, E2E_CLIENT.name],
    );

    // Attiva e non archiviata: il selettore "Aggiungi clausola" mostra solo
    // queste.
    await db.query(
      `
        insert into "QuoteClauseTemplate"
          ("id", "organizationId", "title", "bodyHtml", "position", "isActive",
           "createdAt", "updatedAt")
        values ($1, 'default-organization', $2, $3, 0, true, now(), now())
        on conflict ("id") do update set
          "title" = excluded."title",
          "bodyHtml" = excluded."bodyHtml",
          "isActive" = true,
          "deletedAt" = null,
          "updatedAt" = now()
      `,
      [E2E_CLAUSE_TEMPLATE.id, E2E_CLAUSE_TEMPLATE.title, E2E_CLAUSE_TEMPLATE.bodyHtml],
    );
  } finally {
    await db.end();
  }
}

/** Snapshot di una versione, nella sola parte che i test guardano. */
export interface SnapshotVersione {
  versionNumber: number;
  lines: { title: string }[];
}

/**
 * Snapshot delle versioni di un preventivo, dalla prima all'ultima.
 *
 * Letti dal database perché non c'è una porta HTTP che li restituisca:
 * `GET /api/v1/quotes/[id]/versions` elenca le versioni (numero, autore, PDF),
 * non il documento congelato. L'immutabilità della versione 1 è però la regola
 * che questo flusso deve garantire, quindi vale la verifica diretta.
 */
export async function leggiSnapshotVersioni(
  quoteId: string,
): Promise<SnapshotVersione[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL non impostata: E2E non eseguibili.");

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const result = await db.query<{ versionNumber: number; snapshot: SnapshotVersione }>(
      'select "versionNumber", "snapshot" from "QuoteVersion" where "quoteId" = $1 order by "versionNumber" asc',
      [quoteId],
    );
    return result.rows.map((row) => ({
      versionNumber: row.versionNumber,
      lines: row.snapshot.lines ?? [],
    }));
  } finally {
    await db.end();
  }
}

/**
 * Amministratore di prova della piattaforma (B5a): utente con la sua azienda e una riga in
 * `PlatformAdmin`, senza TOTP (lo attiva il test dall'interfaccia, come farebbe la persona).
 * Non lo semina il setup globale: il login dell'owner di `auth.setup.ts` resta com'e'. Lo chiamano
 * gli spec del pannello (`e2e/piattaforma.spec.ts`), che lo tolgono a fine giro con `removePlatformAdmin`.
 */
export const E2E_PLATFORM_ADMIN = {
  id: "cplatformadmine2e00000000",
  orgId: "cplatformadminorge2e0000",
  email: "e2e-piattaforma-admin@qursor.local",
  password: "e2e-piattaforma-admin-2026!",
};

export async function seedPlatformAdmin(db: Client): Promise<void> {
  const a = E2E_PLATFORM_ADMIN;
  await removePlatformAdmin(db);
  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, 'Azienda amministratore E2E', now(), now())`, [a.orgId]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${a.orgId}`, a.orgId],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [a.orgId]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Amministratore E2E', $2, $3, true, now(), now())`,
    [a.id, a.email, await bcrypt.hash(a.password, 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${a.id}-profile`, a.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${a.id}-membership`, a.orgId, a.id],
  );
  await db.query(`insert into "PlatformAdmin" ("userId", "grantedBy") values ($1, 'e2e')`, [a.id]);
}

/** Toglie aziende e utenti di prova con tutto cio' che hanno nelle tabelle con `organizationId` o `userId`. */
export async function removeTestData(db: Client, orgIds: string[], userIds: string[]): Promise<void> {
  const { rows } = await db.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' and column_name in ('organizationId', 'userId')
       and table_name not in ('Organization', 'User', '_prisma_migrations')`,
  );
  let pending = rows;
  for (let pass = 0; pass < 8 && pending.length > 0; pass++) {
    const failed: typeof rows = [];
    for (const { table_name, column_name } of pending) {
      try {
        await db.query(`delete from "${table_name}" where "${column_name}" = any($1)`, [column_name === "organizationId" ? orgIds : userIds]);
      } catch {
        failed.push({ table_name, column_name });
      }
    }
    pending = failed;
  }
  if (pending.length > 0) throw new Error(`Pulizia incompleta: ${pending.map((p) => p.table_name).join(", ")}`);
  await db.query(`delete from "PlatformAuditLog" where "actorUserId" = any($1)`, [userIds]);
  await db.query(`delete from "User" where "id" = any($1)`, [userIds]);
  await db.query(`delete from "Organization" where "id" = any($1)`, [orgIds]);
}

export async function removePlatformAdmin(db: Client): Promise<void> {
  await removeTestData(db, [E2E_PLATFORM_ADMIN.orgId], [E2E_PLATFORM_ADMIN.id]);
}

/**
 * Fixture della registrazione aperta (C1, `e2e/registrazione.spec.ts`).
 *
 * I prerequisiti per accendere l'interruttore (testi legali con https, fascia di prova non provvisoria) si
 * mettono qui, nel database, senza toccare la regola del pannello: la fascia `team` del database di sviluppo e'
 * provvisoria e non si tocca, ne nasce una dedicata. Le righe di `PlatformSettings` si salvano prima e si
 * rimettono com'erano alla fine. Gli indirizzi di chi si registra nei test iniziano tutti con `e2e-reg-`: la
 * pulizia li riconosce da li, aziende e utenti compresi.
 */
const cuidOf = (etichetta: string) => `c${etichetta}`.padEnd(25, "0").slice(0, 25);

export const E2E_REGISTRATION = {
  emailPrefix: "e2e-reg-",
  planKey: "e2e-registrazione",
  planName: "Fascia E2E registrazione",
  termsUrl: "https://qursor.test/termini",
  privacyUrl: "https://qursor.test/privacy",
  version: "2026-10-e2e",
  /** Un'azienda esistente, con un cliente suo e un invito pendente: la nuova azienda non deve vedere niente di questo. */
  org: { id: cuidOf("e2eregorgcliente"), name: "Azienda esistente registrazione E2E" },
  owner: { id: cuidOf("e2eregownercliente"), email: "e2e-reg-esistente@qursor.local" },
  client: { id: cuidOf("e2eregclientecliente"), name: "Cliente dell'altra azienda E2E" },
  invitedEmail: "e2e-reg-invitato@qursor.local",
} as const;

/** Colonne di `PlatformSettings` toccate dallo spec, com'erano prima. */
export type PlatformSettingsSnapshot = Record<string, unknown>;
const SETTINGS_COLUMNS = [
  "defaultPlanKey",
  "registrationOpen",
  "registrationDailyCap",
  "termsUrl",
  "termsVersion",
  "privacyUrl",
  "privacyVersion",
] as const;

/** Toglie aziende, utenti, registrazioni in attesa e fascia di prova dello spec (i dati di `seedRegistrationFixtures` compresi). */
export async function removeRegistrationFixtures(db: Client): Promise<void> {
  const like = `${E2E_REGISTRATION.emailPrefix}%`;
  const users = await db.query<{ id: string }>(`select "id" from "User" where "email" like $1`, [like]);
  const orgs = await db.query<{ id: string }>(
    `select distinct m."organizationId" as id from "Membership" m where m."userId" = any($1)`,
    [users.rows.map((r) => r.id)],
  );
  const orgIds = [...new Set([E2E_REGISTRATION.org.id, ...orgs.rows.map((r) => r.id)])];
  await db.query(`delete from "PendingRegistration" where "email" like $1`, [like]);
  await db.query(`delete from "Invitation" where "email" like $1`, [like]);
  await removeTestData(db, orgIds, users.rows.map((r) => r.id));
  await db.query(`delete from "Plan" where "key" = $1`, [E2E_REGISTRATION.planKey]);
}

/** Semina le fixture e restituisce le impostazioni di piattaforma com'erano. Interruttori spenti, tetto 20. */
export async function seedRegistrationFixtures(db: Client): Promise<PlatformSettingsSnapshot> {
  const r = E2E_REGISTRATION;
  await removeRegistrationFixtures(db);
  const saved = (await db.query(`select * from "PlatformSettings" where "id" = 'platform'`)).rows[0] as Record<string, unknown> | undefined;
  if (!saved) throw new Error("Riga PlatformSettings mancante");
  // Se una corsa uccisa ha lasciato lo stato di prova, lo snapshot parte dalla base nota e non dallo stato sporco.
  const snapshot = settingsToRestore(Object.fromEntries(SETTINGS_COLUMNS.map((c) => [c, saved[c]])));

  await db.query(
    `insert into "Plan" ("id", "key", "name", "sortOrder", "modules", "allModules", "provisional", "createdAt", "updatedAt")
     values ($1, $2, $3, 99, '{}', true, false, now(), now())`,
    [`plan-${r.planKey}`, r.planKey, r.planName],
  );
  await db.query(
    `update "PlatformSettings" set "defaultPlanKey" = $1, "registrationOpen" = false,
       "registrationDailyCap" = 20, "termsUrl" = $2, "termsVersion" = $3, "privacyUrl" = $4, "privacyVersion" = $3, "updatedAt" = now()
     where "id" = 'platform'`,
    [r.planKey, r.termsUrl, r.version, r.privacyUrl],
  );

  await db.query(`insert into "Organization" ("id", "name", "createdAt", "updatedAt") values ($1, $2, now(), now())`, [r.org.id, r.org.name]);
  await db.query(
    `insert into "Subscription" ("id", "organizationId", "planId", "status", "trialEndsAt", "createdAt", "updatedAt")
     select $1, $2, p."id", 'trial', now() + interval '14 days', now(), now() from "Plan" p where p."key" = 'team'`,
    [`sub-${r.org.id}`, r.org.id],
  );
  await db.query(`insert into "OrganizationSettings" ("organizationId", "updatedAt") values ($1, now())`, [r.org.id]);
  await db.query(
    `insert into "User" ("id", "name", "email", "passwordHash", "isActive", "createdAt", "updatedAt") values ($1, 'Titolare esistente', $2, $3, true, now(), now())`,
    [r.owner.id, r.owner.email, await bcrypt.hash("e2e-registrazione-esistente-2026!", 4)],
  );
  await db.query(`insert into "UserProfile" ("id", "userId", "updatedAt") values ($1, $2, now())`, [`${r.owner.id}-profile`, r.owner.id]);
  await db.query(
    `insert into "Membership" ("id", "organizationId", "userId", "role", "createdAt", "updatedAt") values ($1, $2, $3, 'owner'::"Role", now(), now())`,
    [`${r.owner.id}-membership`, r.org.id, r.owner.id],
  );
  await db.query(
    `insert into "Client" ("id", "organizationId", "name", "type", "status", "createdAt", "updatedAt") values ($1, $2, $3, 'company', 'active', now(), now())`,
    [r.client.id, r.org.id, r.client.name],
  );
  await db.query(
    `insert into "Invitation" ("id", "organizationId", "email", "name", "tokenHash", "status", "expiresAt", "invitedById", "createdAt", "updatedAt")
     values ($1, $2, $3, 'Invitato E2E', $4, 'pending', now() + interval '7 days', $5, now(), now())`,
    [`${r.org.id}-invito`, r.org.id, r.invitedEmail, `e2e-reg-token-hash-${r.org.id}`, r.owner.id],
  );
  await resetRegistrationLimits(db);
  return snapshot;
}

/** Base nota delle impostazioni di registrazione: interruttori spenti, fascia `team`, tetto 20, nessun testo legale. */
const BASELINE_SETTINGS: PlatformSettingsSnapshot = {
  defaultPlanKey: "team",
  registrationOpen: false,
  registrationDailyCap: 20,
  termsUrl: null,
  termsVersion: null,
  privacyUrl: null,
  privacyVersion: null,
};

/** Le impostazioni sono ancora quelle di prova di una corsa interrotta (fascia o testi dell'e2e)? */
function isDirtySettings(s: Record<string, unknown>): boolean {
  const r = E2E_REGISTRATION;
  return s["defaultPlanKey"] === r.planKey || s["termsUrl"] === r.termsUrl || s["privacyUrl"] === r.privacyUrl;
}

/**
 * Cosa rimettere: gli interruttori restano sempre spenti, e uno snapshot sporco (di una corsa uccisa a meta')
 * o assente torna alla base nota invece di riproporre lo stato di prova.
 */
function settingsToRestore(snapshot: PlatformSettingsSnapshot | undefined): PlatformSettingsSnapshot {
  if (!snapshot || isDirtySettings(snapshot)) return { ...BASELINE_SETTINGS };
  return { ...snapshot, registrationOpen: false };
}

/** Rimette le impostazioni di piattaforma com'erano (interruttori spenti) e toglie le fixture. Lo snapshot puo' mancare. */
export async function restoreRegistrationFixtures(db: Client, snapshot: PlatformSettingsSnapshot | undefined): Promise<void> {
  const values = settingsToRestore(snapshot);
  const sets = SETTINGS_COLUMNS.map((c, i) => `"${c}" = $${i + 1}`).join(", ");
  await db.query(`update "PlatformSettings" set ${sets}, "updatedAt" = now() where "id" = 'platform'`, SETTINGS_COLUMNS.map((c) => values[c]));
  await removeRegistrationFixtures(db);
}

/** Per il teardown globale: se una corsa interrotta ha lasciato le impostazioni di prova, torna alla base nota. */
export async function restoreRegistrationSettingsIfDirty(db: Client): Promise<void> {
  const { rows } = await db.query(`select * from "PlatformSettings" where "id" = 'platform'`);
  if (rows[0] && isDirtySettings(rows[0] as Record<string, unknown>)) await restoreRegistrationFixtures(db, undefined);
}

/** Giorni di attesa messi dallo spec della cancellazione: un valore insolito, che fa riconoscere le impostazioni di prova rimaste dopo una corsa uccisa. */
export const E2E_DELETION_GRACE_DAYS = 31;

/** Per il teardown globale e per lo spec: se restano le impostazioni di prova della cancellazione, torna alla base nota (esecuzione spenta, 30 giorni). */
export async function restoreDeletionSettingsIfDirty(db: Client): Promise<void> {
  await db.query(
    `update "PlatformSettings" set "deletionRunEnabled" = false, "deletionRunEnabledSince" = null, "deletionGraceDays" = 30, "updatedAt" = now()
     where "id" = 'platform' and "deletionGraceDays" = $1`,
    [E2E_DELETION_GRACE_DAYS],
  );
}

/** I contatori dei limiti di registrazione, login e secondo passo persistono tra un giro e l'altro. */
export async function resetRegistrationLimits(db: Client): Promise<void> {
  await db.query(
    `delete from "RateLimitBucket" where "key" like 'register:%' or "key" like 'login:%' or "key" like 'totp:%'
       or "key" like 'mfa-ticket:%' or "key" like 'platform:%' or "key" like 'invite:%'`,
  );
}
