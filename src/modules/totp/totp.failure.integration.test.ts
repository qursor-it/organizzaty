import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { codeFor, startMailbox, type Mailbox } from "@/tests/integration/totp";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: vi.fn(), signOut: vi.fn() }));

// Il registro dell'azienda dell'azzeramento si fa fallire da qui.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/audit/audit.service")>();
  return { ...actual, writeAuditLog: vi.fn(actual.writeAuditLog) };
});

// La cancellazione e' il cuore della transazione: si fa fallire da qui.
vi.mock("./totp.repository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./totp.repository")>();
  return {
    ...actual,
    deleteConfirmedTotp: vi.fn(actual.deleteConfirmedTotp),
    organizationOfUserForAudit: vi.fn(actual.organizationOfUserForAudit),
  };
});

import type { PlatformAdminActor } from "@/lib/platform/as-platform";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { resetUserTotp } from "@/modules/platform/platform.service";
import * as repo from "./totp.repository";
import { beginEnrollment, confirmEnrollment, disableTotp, hasConfirmedTotp } from "./totp.service";

const tag = randomUUID().slice(0, 8);
let orgId = "";
let mailbox: Mailbox;
const userIds: string[] = [];
const operator = { id: `u-zinteg-totpfail-op-${tag}`, email: `op-${tag}@test.local`, name: "Operatore Prova" } as PlatformAdminActor;

beforeAll(async () => {
  vi.stubEnv("EMAIL_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  mailbox = await startMailbox();
  orgId = (await createTestOrganization({ data: { name: `ZIntegTest TotpFail ${tag}` } })).id;
}, 60_000);

afterAll(async () => {
  await platformDb.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${`platform:action:${operator.id}`}`;
  await platformDb.auditLog.deleteMany({ where: { organizationId: orgId } });
  await platformDb.auditLog.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userTotp.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: orgId } });
  await mailbox.close();
  vi.unstubAllEnvs();
});

async function activeUser() {
  const id = `u-zinteg-totpfail-${randomUUID()}`;
  const email = `${id}@test.local`;
  await platformDb.user.create({
    data: { id, name: "Anna Verdi", email, passwordHash: "x", memberships: { create: { organizationId: orgId, role: Role.member } } },
  });
  userIds.push(id);
  const begin = await beginEnrollment(id, email);
  await confirmEnrollment(id, codeFor(begin.secret, -1));
  return { id, email, secret: begin.secret };
}

describe("disattivazione con la transazione che fallisce", () => {
  it("il TOTP resta, le sessioni non si chiudono, nessuna riga d'audit e nessuna email; al secondo tentativo riesce", async () => {
    const u = await activeUser();
    mailbox.clear();
    // Cancellazione e passwordChangedAt si fanno davvero dentro la transazione, poi la funzione lancia: deve tornare tutto indietro.
    const actual = await vi.importActual<typeof import("./totp.repository")>("./totp.repository");
    vi.mocked(repo.deleteConfirmedTotp).mockImplementationOnce(async (...a) => {
      expect(await actual.deleteConfirmedTotp(...a)).toBe(true);
      throw new Error("scrittura rifiutata");
    });
    const codesBefore = await platformDb.totpRecoveryCode.count({ where: { userId: u.id } });
    expect(codesBefore).toBeGreaterThan(0);

    await expect(disableTotp(u.id, "totp", codeFor(u.secret, 0))).rejects.toThrow("scrittura rifiutata");
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    expect(await platformDb.userTotp.count({ where: { userId: u.id } })).toBe(1);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(codesBefore);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "totp.disabled" } })).toBe(0);
    expect(mailbox.mailsTo(u.email).some((m) => /disattivato/i.test(m))).toBe(false);

    // Il passo 0 e' speso dal tentativo fallito: il successivo e' accettato dalla finestra.
    await disableTotp(u.id, "totp", codeFor(u.secret, 1));
    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(mailbox.mailsTo(u.email).filter((m) => /disattivato/i.test(m))).toHaveLength(1);
  });
});

describe("registro dell'azienda che non si scrive", () => {
  it("la disattivazione riesce lo stesso e l'email parte", async () => {
    const u = await activeUser();
    mailbox.clear();
    vi.mocked(repo.organizationOfUserForAudit).mockRejectedValueOnce(new Error("database caduto"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(disableTotp(u.id, "totp", codeFor(u.secret, 0))).resolves.toBeUndefined();
      expect(await hasConfirmedTotp(u.id)).toBe(false);
      expect(await platformDb.auditLog.count({ where: { userId: u.id, action: "totp.disabled" } })).toBe(0);
      expect(mailbox.mailsTo(u.email).filter((m) => /disattivato/i.test(m))).toHaveLength(1);
      expect(errors.mock.calls.flat().join(" ")).not.toContain("database caduto");
    } finally {
      errors.mockRestore();
    }
  });
});

describe("azzeramento dal pannello con un guasto", () => {
  it("la cancellazione fallisce dopo aver scritto: il TOTP resta, nessuna riga e nessuna email; al secondo tentativo riesce", async () => {
    const u = await activeUser();
    mailbox.clear();
    const actual = await vi.importActual<typeof import("./totp.repository")>("./totp.repository");
    vi.mocked(repo.deleteConfirmedTotp).mockImplementationOnce(async (...a) => {
      expect(await actual.deleteConfirmedTotp(...a)).toBe(true);
      throw new Error("scrittura rifiutata");
    });
    const codesBefore = await platformDb.totpRecoveryCode.count({ where: { userId: u.id } });

    await expect(resetUserTotp(operator, orgId, u.id, "Ha perso telefono e codici")).rejects.toThrow("scrittura rifiutata");
    expect(await hasConfirmedTotp(u.id)).toBe(true);
    expect(await platformDb.totpRecoveryCode.count({ where: { userId: u.id } })).toBe(codesBefore);
    expect((await platformDb.user.findUniqueOrThrow({ where: { id: u.id } })).passwordChangedAt).toBeNull();
    expect(await platformDb.platformAuditLog.count({ where: { entityId: u.id, action: "totp.reset" } })).toBe(0);
    expect(await platformDb.auditLog.count({ where: { entityId: u.id, action: "totp.reset" } })).toBe(0);
    expect(mailbox.mailsTo(u.email).some((m) => /azzerato dal supporto/i.test(m))).toBe(false);

    await resetUserTotp(operator, orgId, u.id, "Ha perso telefono e codici");
    expect(await hasConfirmedTotp(u.id)).toBe(false);
    expect(mailbox.mailsTo(u.email).filter((m) => /azzerato dal supporto/i.test(m))).toHaveLength(1);
  });

  it("il registro dell'azienda non si scrive: l'azzeramento riesce lo stesso e l'email parte", async () => {
    const u = await activeUser();
    mailbox.clear();
    vi.mocked(writeAuditLog).mockRejectedValueOnce(new Error("database caduto"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(resetUserTotp(operator, orgId, u.id, "Ha perso telefono e codici")).resolves.toBeUndefined();
      expect(await hasConfirmedTotp(u.id)).toBe(false);
      expect(await platformDb.platformAuditLog.count({ where: { entityId: u.id, action: "totp.reset" } })).toBe(1);
      expect(await platformDb.auditLog.count({ where: { entityId: u.id, action: "totp.reset" } })).toBe(0);
      expect(mailbox.mailsTo(u.email).filter((m) => /azzerato dal supporto/i.test(m))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
  });
});
