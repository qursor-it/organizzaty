import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Primo avvio sul database vero, ma su un database temporaneo creato dal test con le migrazioni e poi eliminato:
 * hub-verify-pg contiene gia' utenti di altre suite, quindi `needsSetup()` li' e' sempre falso e non si puo'
 * ne' toccare l'azienda di default ne' cancellare righe altrui. Il service si importa DOPO aver puntato
 * `DATABASE_URL` al database temporaneo (i client di `@/lib/db` leggono l'ambiente all'import).
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

const baseUrl = process.env.DATABASE_URL ?? "";
const dbName = `zinteg_setup_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const PASSWORD = "PasswordSicura123";
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["DATABASE_URL", "DATABASE_URL_APP", "DATABASE_URL_PLATFORM", "DATABASE_URL_EXPORT"] as const;

let service: typeof import("./setup.service");
let db: typeof import("@/lib/db");

function urlFor(name: string): string {
  const u = new URL(baseUrl);
  u.pathname = `/${name}`;
  return u.toString();
}

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: urlFor("postgres") });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

let counter = 0;
const input = (over: Record<string, unknown> = {}) => ({
  organizationName: "Studio Rossi",
  name: "Mario Rossi",
  email: `zinteg-setup-${counter++}@test.local`,
  password: PASSWORD,
  ...over,
});
let ipCounter = 0;
const ctx = () => ({ ip: `zinteg-setup-ip-${ipCounter++}` });

/** Riporta il database temporaneo (solo il suo) allo stato "appena migrato". */
async function reset() {
  await db.platformDb.$executeRawUnsafe(`DELETE FROM "AuditLog"`);
  await db.platformDb.$executeRawUnsafe(`DELETE FROM "PlatformAdmin"`);
  await db.platformDb.$executeRawUnsafe(`DELETE FROM "User" WHERE "isServiceAccount" = false`);
  await db.platformDb.$executeRawUnsafe(`UPDATE "Organization" SET "name" = 'Organizzaty' WHERE "id" = 'default-organization'`);
}

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  await withAdmin((c) => c.query(`CREATE DATABASE "${dbName}"`));
  const tempUrl = urlFor(dbName);
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: tempUrl },
    stdio: "pipe",
  });
  process.env.DATABASE_URL = tempUrl;
  delete process.env.DATABASE_URL_APP;
  delete process.env.DATABASE_URL_PLATFORM;
  delete process.env.DATABASE_URL_EXPORT;
  db = await import("@/lib/db");
  service = await import("./setup.service");
}, 240_000);

afterAll(async () => {
  await db?.disconnectDb().catch(() => undefined);
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)).catch(() => undefined);
}, 60_000);

// Le integration partono con ORGANIZZATY_HOSTED=true: qui serve l'installazione self-hosted.
beforeEach(() => {
  vi.stubEnv('ORGANIZZATY_HOSTED', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const passwordUsers = () => db.platformDb.user.count({ where: { passwordHash: { not: null } } });

describe("needsSetup", () => {
  it("e' vero con al piu' il service account senza password, falso con un utente con password", async () => {
    await reset();
    await db.platformDb.user.upsert({
      where: { email: "claude@organizzaty.local" },
      update: {},
      create: { email: "claude@organizzaty.local", name: "Claude", passwordHash: null, isServiceAccount: true },
    });
    expect(await service.needsSetup()).toBe(true);
    await db.platformDb.user.create({ data: { email: "zinteg-setup-pw@test.local", name: "P", passwordHash: "x" } });
    expect(await service.needsSetup()).toBe(false);
  });
});

describe('chiusure del primo avvio', () => {
  it('un utente senza password chiude il primo avvio', async () => {
    await reset();
    await db.platformDb.user.create({ data: { email: 'zinteg-setup-google@test.local', name: 'G', passwordHash: null } });
    expect(await service.needsSetup()).toBe(false);
    await expect(service.performFirstSetup(input(), ctx())).rejects.toBeInstanceOf(service.SetupAlreadyDoneError);
    expect(await db.platformDb.platformAdmin.count()).toBe(0);
  });

  it('con soli service account il primo avvio e aperto', async () => {
    await reset();
    await db.platformDb.user.upsert({
      where: { email: 'claude@organizzaty.local' },
      update: {},
      create: { email: 'claude@organizzaty.local', name: 'Claude', passwordHash: null, isServiceAccount: true },
    });
    expect(await service.needsSetup()).toBe(true);
  });

  it('nel hosting (ORGANIZZATY_HOSTED=true) e sempre chiuso, anche a database vuoto', async () => {
    await reset();
    vi.stubEnv('ORGANIZZATY_HOSTED', 'true');
    expect(await service.needsSetup()).toBe(false);
    await expect(service.performFirstSetup(input(), ctx())).rejects.toBeInstanceOf(service.SetupAlreadyDoneError);
    expect(await passwordUsers()).toBe(0);
  });
});

describe('performFirstSetup', () => {
  it("su database vuoto crea utente, profilo, membership owner, amministratore di piattaforma, rinomina l'azienda e scrive l'audit", async () => {
    await reset();
    const { userId } = await service.performFirstSetup(input({ organizationName: "Acme Srl" }), ctx());
    const user = await db.platformDb.user.findUnique({
      where: { id: userId },
      include: { profile: true, memberships: true },
    });
    expect(user?.passwordHash).toBeTruthy();
    expect(user?.passwordHash).not.toBe(PASSWORD);
    expect(user?.profile).not.toBeNull();
    expect(user?.memberships).toHaveLength(1);
    expect(user?.memberships[0]).toMatchObject({ organizationId: "default-organization", role: "owner" });
    expect(await db.platformDb.platformAdmin.findUnique({ where: { userId } })).not.toBeNull();
    const org = await db.platformDb.organization.findUnique({ where: { id: "default-organization" } });
    expect(org?.name).toBe("Acme Srl");
    const audit = await db.platformDb.auditLog.findFirst({ where: { action: "user.created", entityId: userId } });
    expect(audit?.organizationId).toBe("default-organization");
    expect(await service.needsSetup()).toBe(false);
  });

  it("la seconda chiamata lancia SetupAlreadyDoneError e non aggiunge righe", async () => {
    await reset();
    await service.performFirstSetup(input(), ctx());
    const count = async () => ({ users: await db.platformDb.user.count(), admins: await db.platformDb.platformAdmin.count() });
    const before = await count();
    await expect(service.performFirstSetup(input(), ctx())).rejects.toBeInstanceOf(service.SetupAlreadyDoneError);
    expect(await count()).toEqual(before);
  });

  it("con un utente con password gia' presente rifiuta e non rinomina l'azienda", async () => {
    await reset();
    await db.platformDb.user.create({ data: { email: "zinteg-setup-existing@test.local", name: "E", passwordHash: "x" } });
    const orgBefore = await db.platformDb.organization.findUnique({ where: { id: "default-organization" } });
    await expect(service.performFirstSetup(input({ organizationName: "Intruso" }), ctx())).rejects.toBeInstanceOf(
      service.SetupAlreadyDoneError,
    );
    const orgAfter = await db.platformDb.organization.findUnique({ where: { id: "default-organization" } });
    expect(orgAfter?.name).toBe(orgBefore?.name);
    expect(await db.platformDb.platformAdmin.count()).toBe(0);
  });

  it("due chiamate concorrenti con email diverse: una riesce, una lancia SetupAlreadyDoneError", async () => {
    await reset();
    const results = await Promise.allSettled([
      service.performFirstSetup(input(), ctx()),
      service.performFirstSetup(input(), ctx()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(service.SetupAlreadyDoneError);
    expect(await passwordUsers()).toBe(1);
  });

  it("un input non valido non crea nulla", async () => {
    await reset();
    await expect(service.performFirstSetup(input({ password: "corta" }), ctx())).rejects.toThrow();
    expect(await passwordUsers()).toBe(0);
  });
});
