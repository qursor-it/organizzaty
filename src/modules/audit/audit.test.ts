import { describe, it, expect, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import type { AuditDbClient } from "./audit.repository";
import { AUDIT_ACTION_LABELS } from "./audit.types";
import { listAuditLogs, recordAudit, writeAuditLog } from "./audit.service";

type CreateArgs = { data: Record<string, unknown> };

/** Client Prisma finto che cattura le chiamate a auditLog.create. */
function fakeClient(impl?: () => Promise<unknown>) {
  const create = vi.fn<(args: CreateArgs) => Promise<unknown>>(
    impl ?? (() => Promise.resolve({})),
  );
  const client = { auditLog: { create } } as unknown as AuditDbClient;
  return { client, create };
}

describe("audit service", () => {
  it("registra una entry con i campi attesi", async () => {
    const { client, create } = fakeClient();

    await recordAudit(
      {
        userId: "u_1",
        action: "client.created",
        entityType: "Client",
        entityId: "c_1",
        after: { name: "ACME" },
      },
      client,
    );

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      data: {
        userId: "u_1",
        action: "client.created",
        entityType: "Client",
        entityId: "c_1",
        before: undefined,
        after: { name: "ACME" },
        channel: null,
        ipAddress: null,
        userAgent: null,
      },
    });
  });

  it("normalizza userId mancante a null (azione di sistema)", async () => {
    const { client, create } = fakeClient();

    await recordAudit(
      { action: "user.role_changed", entityType: "User", entityId: "u_2" },
      client,
    );

    expect(create.mock.calls[0][0].data.userId).toBeNull();
  });

  it("recordAudit propaga l'errore (modalità stretta/transazionale)", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("db down")));

    await expect(
      recordAudit(
        { action: "invoice.created", entityType: "Invoice", entityId: "i_1" },
        client,
      ),
    ).rejects.toThrow("db down");
  });

  it("writeAuditLog è best-effort: non rilancia se la scrittura fallisce", async () => {
    const { client, create } = fakeClient(() =>
      Promise.reject(new Error("db down")),
    );
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      writeAuditLog(
        { action: "payment.created", entityType: "Payment", entityId: "p_1" },
        client,
      ),
    ).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("listAuditLogs (lettura)", () => {
  it("member non può leggere l'audit log", async () => {
    const member: AuthUser = { id: "m1", role: Role.member, isActive: true };
    await expect(listAuditLogs(member, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("etichette", () => {
  it("le azioni del codice a due passaggi hanno un nome italiano", () => {
    expect(AUDIT_ACTION_LABELS["totp.disabled"]).toBe("Secondo fattore disattivato");
    expect(AUDIT_ACTION_LABELS["totp.reset"]).toBe("Secondo fattore azzerato dal supporto");
  });
});
