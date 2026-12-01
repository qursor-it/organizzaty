import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { disconnectDb, platformDb } from "@/lib/db";
import { rateLimitReset } from "@/lib/rate-limit";
import { deleteTestOrganizations } from "@/tests/integration/organizations";

/**
 * Ripiego dell'ingresso dopo la conferma (C1, task 12a, rimandato dal 7b), sul database vero: la conferma crea
 * l'account, poi `signIn` fallisce (AuthError). L'azione non deve perdere l'account ne' mostrare un errore:
 * rimanda a `/login?registrato=1`; il messaggio "Account creato, accedi." della pagina lo prova l'e2e. Il successo di `signIn`
 * (che lancia un redirect) e' coperto dall'e2e; qui si forza il fallimento, che in un browser non si puo' provocare.
 */
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void pending.push(work) }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => null) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock("@/auth", () => ({
  signIn: vi.fn(async () => {
    const { AuthError } = await import("next-auth");
    throw new AuthError("CredentialsSignin");
  }),
}));

import { confirmRegistrationAction } from "@/app/registrati/conferma/[token]/actions";
import { requestRegistration } from "./registration.service";

const tag = randomUUID().slice(0, 8);
const email = `zinteg-fallback-${tag}@test.local`;
const ENV_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;
const originalEnv: Record<string, string | undefined> = {};
const pending: Array<() => Promise<void>> = [];
let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
let dir = "";
let stub: Awaited<ReturnType<typeof startSmtpStub>>;

beforeAll(async () => {
  originalRow = (await platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } })) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "fallback-"));
  stub = await startSmtpStub({ dir });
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
      registrationDailyCap: 1000,
      termsUrl: "https://example.com/termini",
      termsVersion: "2026-10",
      privacyUrl: "https://example.com/privacy",
      privacyVersion: "2026-10",
    },
  });
  await rateLimitReset("register:global:day");
}, 60_000);

afterAll(async () => {
  const user = await platformDb.user.findUnique({ where: { email }, include: { memberships: true } });
  if (user) {
    const orgIds = user.memberships.map((m) => m.organizationId);
    await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await platformDb.legalAcceptance.deleteMany({ where: { userId: user.id } });
    await platformDb.userProfile.deleteMany({ where: { userId: user.id } });
    await platformDb.membership.deleteMany({ where: { userId: user.id } });
    await platformDb.organizationSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
    await platformDb.user.delete({ where: { id: user.id } });
    await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  }
  await platformDb.pendingRegistration.deleteMany({ where: { email } });
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" LIKE ${`%zinteg-fallback-${tag}%`}`;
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
  await disconnectDb();
});

describe("conferma con ingresso fallito", () => {
  it("l'account nasce, l'azione rimanda a /login?registrato=1 senza errori e il link e' consumato", async () => {
    await requestRegistration(
      { name: "Mario Rossi", email, organizationName: `ZIntegTest Fallback ${tag}`, invoicingMode: "azienda", acceptTerms: "on", ip: `zinteg-fallback-${tag}-ip` },
      (work) => void pending.push(work),
    );
    await Promise.all(pending.splice(0).map((work) => work()));
    const mail = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8").replace(/=\r?\n/g, "").replace(/=3D/g, "="))[0]!;
    const token = /registrati\/conferma\/([\w-]{43})/.exec(mail)![1]!;

    const form = new FormData();
    form.set("token", token);
    form.set("password", "Password-Lunga-123");
    form.set("confirm", "Password-Lunga-123");
    await expect(confirmRegistrationAction({}, form)).rejects.toThrow("NEXT_REDIRECT /login?registrato=1");

    const user = await platformDb.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
    expect(user.memberships).toHaveLength(1);
    expect(await platformDb.pendingRegistration.count({ where: { email } })).toBe(0);
    // Il link e' consumato: riaprirlo non crea un secondo account.
    await expect(confirmRegistrationAction({}, form)).resolves.toEqual({ failure: "invalid" });
  });
});
