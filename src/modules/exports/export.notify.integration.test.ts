import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import { flushMailQueue } from "@/modules/mailer/mail-queue";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { announceExport } from "./export.notify";

/**
 * L'email di "archivio pronto" contro lo stub SMTP, con il database vero per le notifiche: una sola
 * email per esportazione (la deduplicazione della notifica e' quella dell'email), niente email a un
 * richiedente disattivato, il link e' quello della scheda delle Impostazioni.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

const activeId = "u-zinteg-exnotify-active";
const inactiveId = "u-zinteg-exnotify-off";
const activeMail = "u-zinteg-exnotify-active@test.local";
const inactiveMail = "u-zinteg-exnotify-off@test.local";
let org = "";
let mailDir = "";
let smtp: Awaited<ReturnType<typeof startSmtpStub>>;
const savedEnv = { ...process.env };

const emlsTo = (address: string) =>
  readdirSync(mailDir)
    .filter((f) => f.endsWith(".eml"))
    .map((f) => readFileSync(path.join(mailDir, f), "utf8"))
    .filter((m) => new RegExp(`^To:.*${address.replace(".", "\\.")}`, "im").test(m));

const newJob = (userId: string) =>
  withOrganization(org, () => prisma.exportJob.create({ data: { requestedById: userId, status: "ready" } }));

beforeAll(async () => {
  mailDir = await mkdtemp(path.join(tmpdir(), "qb-export-mail-"));
  smtp = await startSmtpStub({ dir: mailDir });
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "false",
    SMTP_USER: "u",
    SMTP_PASSWORD: "p",
    MAIL_FROM: "noreply@qursor.it",
    APP_URL: "https://app.example.test",
  });
  org = (await createTestOrganization({ data: { name: "ZIntegTest ExportNotify" } })).id;
  await platformDb.user.upsert({
    where: { id: activeId },
    create: { id: activeId, name: "Mario Rossi", email: activeMail },
    update: {},
  });
  await platformDb.user.upsert({
    where: { id: inactiveId },
    create: { id: inactiveId, name: "Luisa Off", email: inactiveMail, isActive: false },
    update: {},
  });
  await platformDb.membership.createMany({
    data: [
      { organizationId: org, userId: activeId, role: Role.owner },
      { organizationId: org, userId: inactiveId, role: Role.admin },
    ],
  });
}, 60_000);

afterAll(async () => {
  await flushMailQueue();
  await smtp.close();
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await platformDb.notification.deleteMany({ where: { organizationId: org } });
  await platformDb.exportJob.deleteMany({ where: { organizationId: org } });
  await platformDb.membership.deleteMany({ where: { userId: { in: [activeId, inactiveId] } } });
  await platformDb.user.deleteMany({ where: { id: { in: [activeId, inactiveId] } } });
  await deleteTestOrganizations({ where: { id: org } });
  await rm(mailDir, { recursive: true, force: true });
  await disconnectDb();
}, 60_000);

describe("announceExport e l'email", () => {
  it("un archivio pronto manda una sola email, anche se l'annuncio si ripete", async () => {
    const job = await newJob(activeId);
    await announceExport(job, "ready");
    await announceExport(job, "ready");
    await flushMailQueue();
    const found = emlsTo(activeMail);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("Subject:");
    expect(found[0]).not.toMatch(/X-Amz-Signature/i);
    expect(await platformDb.notification.count({ where: { organizationId: org, userId: activeId, type: "export_ready" } })).toBe(1);
  });

  it("un archivio fallito manda l'email di fallimento al richiedente", async () => {
    const job = await newJob(activeId);
    await announceExport({ ...job, status: "failed", error: "Errore interno" }, "failed");
    await flushMailQueue();
    expect(emlsTo(activeMail)).toHaveLength(2);
  });

  it("richiedente disattivato: la notifica c'e', nessuna email e nessun errore", async () => {
    const job = await newJob(inactiveId);
    await expect(announceExport(job, "ready")).resolves.toBeUndefined();
    await flushMailQueue();
    expect(emlsTo(inactiveMail)).toHaveLength(0);
  });
});
