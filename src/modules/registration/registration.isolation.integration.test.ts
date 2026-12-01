import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { rateLimitReset } from "@/lib/rate-limit";
import * as exportRepo from "@/modules/exports/export.repository";
import { copyOrganizationRows, createScratchDatabase, type ScratchDatabase } from "@/modules/exports/export.scratch";
import { planTables } from "@/modules/exports/export.tables";
import * as userRepo from "@/modules/users/user.repository";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Isolamento esteso (C1, task 12a, rimandato dal 7a): due aziende nate da registrazione una dopo l'altra e una
 * azienda esistente. Con il client dell'app nel contesto di una, task, utenti ed esportazioni delle altre due
 * non si vedono, in nessuna delle tre direzioni. Si parte dal flusso vero (richiesta, email, conferma), non da
 * righe scritte a mano. Aziende e indirizzi sono di questo test (tag casuale): non conta niente di quanto gia'
 * presente nel database di prova. Pulizia in fondo.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

import { confirmRegistration, requestRegistration } from "./registration.service";

const tag = randomUUID().slice(0, 8);
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const originalEnv: Record<string, string | undefined> = {};
let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;
const jobs: Array<() => Promise<void>> = [];
const defer = (work: () => Promise<void>) => void jobs.push(work);
const settle = async () => {
  await Promise.all(jobs.splice(0).map((work) => work()));
};
const mailsTo = (email: string) =>
  readdirSync(dir)
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="))
    .filter((m) => m.includes(email));

interface Company {
  orgId: string;
  userId: string;
  email: string;
  taskTitle: string;
}
const companies: Company[] = [];
let scratch: ScratchDatabase | null = null;
const hasExportRole = Boolean(process.env.DATABASE_URL_EXPORT?.trim() && process.env.PG_BIN_DIR?.trim());

/** Registrazione completa: richiesta, email dello stub, conferma con la password scelta. */
async function register(label: string): Promise<Company> {
  const email = `zinteg-iso-${tag}-${label}@test.local`;
  const ip = `zinteg-iso-${tag}-${label}-ip`;
  await requestRegistration({ name: `Titolare ${label}`, email, organizationName: `ZIntegTest Iso ${label} ${tag}`, invoicingMode: "azienda", acceptTerms: "on", ip }, defer);
  await settle();
  const token = /registrati\/conferma\/([\w-]{43})/.exec(mailsTo(email)[0]!)![1]!;
  const result = await confirmRegistration({ ip, token, password: "Password-Lunga-123" });
  expect(result).toEqual({ ok: true, email });
  const user = await platformDb.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
  expect(user.memberships).toHaveLength(1);
  return { orgId: user.memberships[0]!.organizationId, userId: user.id, email, taskTitle: `zinteg-iso task ${label} ${tag}` };
}

async function seedData(c: Company): Promise<void> {
  await platformDb.task.create({ data: { organizationId: c.orgId, code: `ZISO-${c.orgId.slice(-6)}`, title: c.taskTitle } });
  await withOrganization(c.orgId, () => prisma.exportJob.create({ data: { requestedById: c.userId, status: "ready" } }));
}

beforeAll(async () => {
  originalRow = (await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } })) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "iso-"));
  stub = await startSmtpStub({ dir });
  vi.spyOn(console, "info").mockImplementation(() => {});
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(stub.port),
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.it",
  });
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: false } });
  await platformDb.platformSettings.update({
    where: { id: "platform" },
    data: {
      defaultPlanKey: "team",
      registrationOpen: true,
      // Largo: le aziende nate da registrazione nelle ultime 24 ore (di altre prove) non devono contare.
      registrationDailyCap: 1000,
      termsUrl: "https://example.com/termini",
      termsVersion: "2026-10",
      privacyUrl: "https://example.com/privacy",
      privacyVersion: "2026-10",
    },
  });
  await rateLimitReset("register:global:day");

  // Due aziende registrate di fila...
  companies.push(await register("prima"));
  companies.push(await register("seconda"));
  // ...e una esistente, con un suo utente.
  const existingOrg = (await createTestOrganization({ data: { name: `ZIntegTest Iso esistente ${tag}` } })).id;
  const existingEmail = `zinteg-iso-${tag}-esistente@test.local`;
  const existingUser = await platformDb.user.create({
    data: { name: "Titolare esistente", email: existingEmail, memberships: { create: { organizationId: existingOrg, role: Role.owner } } },
  });
  companies.push({ orgId: existingOrg, userId: existingUser.id, email: existingEmail, taskTitle: `zinteg-iso task esistente ${tag}` });
  for (const c of companies) await seedData(c);
}, 90_000);

afterAll(async () => {
  await scratch?.drop().catch(() => undefined);
  const orgIds = companies.map((c) => c.orgId);
  const userIds = companies.map((c) => c.userId);
  await platformDb.exportJob.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.task.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.legalAcceptance.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { organizationId: { in: orgIds } }] } });
  await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await platformDb.pendingRegistration.deleteMany({ where: { email: { startsWith: `zinteg-iso-${tag}` } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`%zinteg-iso-${tag}%`}`;
  const { id, updatedAt, ...rest } = originalRow;
  void id;
  void updatedAt;
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: rest as never });
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: originalTeamProvisional } });
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
  await rateLimitReset("register:global:day");
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  await disconnectDb();
});

describe("tre aziende: due nate da registrazione e una esistente", () => {
  it("le due registrate sono davvero due aziende diverse, con origine registrazione, e l'esistente no", async () => {
    expect(new Set(companies.map((c) => c.orgId)).size).toBe(3);
    const rows = await platformDb.organization.findMany({ where: { id: { in: companies.map((c) => c.orgId) } }, select: { id: true, signupSource: true } });
    const source = (c: Company) => rows.find((r) => r.id === c.orgId)!.signupSource;
    expect(source(companies[0]!)).toBe("self_registration");
    expect(source(companies[1]!)).toBe("self_registration");
    expect(source(companies[2]!)).not.toBe("self_registration");
  });

  it.each([0, 1, 2])("nel contesto dell'azienda %i si vedono i propri task, utenti ed esportazioni e nessuno delle altre", async (index) => {
    const mine = companies[index]!;
    const others = companies.filter((_c, i) => i !== index);

    const tasks = await withOrganization(mine.orgId, () => prisma.task.findMany({ where: { title: { startsWith: "zinteg-iso task" } } }));
    expect(tasks.map((t) => t.title)).toEqual([mine.taskTitle]);

    const users = await withOrganization(mine.orgId, () => userRepo.listUsers());
    expect(users.map((u) => u.id)).toEqual([mine.userId]);
    for (const other of others) expect(users.map((u) => u.email)).not.toContain(other.email);

    const exports = await withOrganization(mine.orgId, () => prisma.exportJob.findMany());
    expect(exports).toHaveLength(1);
    expect(exports[0]!.requestedById).toBe(mine.userId);
    const latest = await withOrganization(mine.orgId, () => exportRepo.findLatest());
    expect(latest?.requestedById).toBe(mine.userId);

    // Cercare per id un task o un utente dell'altra azienda non trova niente.
    for (const other of others) {
      const foreignTask = await platformDb.task.findFirstOrThrow({ where: { organizationId: other.orgId } });
      expect(await withOrganization(mine.orgId, () => prisma.task.findUnique({ where: { id: foreignTask.id } }))).toBeNull();
      expect(await withOrganization(mine.orgId, () => userRepo.findById(other.userId))).toBeNull();
    }
  });
});

/**
 * Un'esportazione vera della prima azienda registrata (database temporaneo di `hub_export`, stessa copia del job):
 * nel temporaneo ci sono solo gli id di quell'azienda, nessuno delle altre due. Serve `DATABASE_URL_EXPORT` e
 * `PG_BIN_DIR`: senza, il blocco e' saltato in modo esplicito.
 */
describe.skipIf(!hasExportRole)("esportazione dell'azienda registrata", () => {
  it("il temporaneo della prima azienda ha solo i suoi task, utenti, profili e appartenenze", async () => {
    const mine = companies[0]!;
    const others = companies.slice(1);
    const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await owner.connect();
    try {
      const plan = await planTables(owner);
      scratch = await createScratchDatabase({ exportUrl: process.env.DATABASE_URL_EXPORT!, jobId: `iso${tag}` });
      await copyOrganizationRows({ appUrl: process.env.DATABASE_URL_APP?.trim() || process.env.DATABASE_URL!, scratch, organizationId: mine.orgId, plan });
    } finally {
      await owner.end();
    }
    const c = new pg.Client({ connectionString: scratch!.url });
    await c.connect();
    try {
      const col = async (sql: string) => (await c.query(sql)).rows.map((r) => Object.values(r)[0] as string).sort();
      expect(await col(`SELECT id FROM "Organization"`)).toEqual([mine.orgId]);
      expect(await col(`SELECT title FROM "Task" WHERE title LIKE 'zinteg-iso task%'`)).toEqual([mine.taskTitle]);
      expect(await col(`SELECT id FROM "User"`)).toEqual([mine.userId]);
      expect(await col(`SELECT "userId" FROM "UserProfile"`)).toEqual([mine.userId]);
      expect(await col(`SELECT "userId" FROM "Membership"`)).toEqual([mine.userId]);
      for (const other of others) {
        expect(await col(`SELECT id FROM "Organization" WHERE id = '${other.orgId}'`)).toEqual([]);
        expect(await col(`SELECT id FROM "User" WHERE id = '${other.userId}'`)).toEqual([]);
        expect(await col(`SELECT title FROM "Task" WHERE title = '${other.taskTitle}'`)).toEqual([]);
      }
    } finally {
      await c.end();
    }
  }, 120_000);
});
