import { describe, it, expect, vi, beforeEach } from "vitest";
import fc from "fast-check";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { accountBalance } from "./money.balance";
import { roundMoney } from "@/lib/money";

vi.mock("./money.repository");
// Mock parziale: `auditActor` è puro (chi + canale) e va tenuto vero —
// rifarlo nel mock significherebbe provare il mock.
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  writeAuditLog: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/modules/timeline/timeline.service", () => ({ recordTimelineEvent: vi.fn() }));
vi.mock("@/lib/db", () => {
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return { prisma, transaction: prisma.$transaction };
});

import * as moneyRepo from "./money.repository";
import { recordAudit } from "@/modules/audit/audit.service";
import {
  createMovement,
  deleteMovement,
} from "./money.service";
import type { MoneyMovementData } from "./money.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function movement(over: Partial<MoneyMovementData> = {}): MoneyMovementData {
  return {
    id: "mv1",
    fromAccountId: null,
    toAccountId: "a1",
    clientId: null,
    projectId: null,
    invoiceId: null,
    paymentId: null,
    expenseId: null,
    personalInvoiceId: null,
    amount: 100,
    currency: "EUR",
    movementDate: new Date("2026-01-15T12:00:00.000Z"),
    reason: null,
    notes: null,
    createdById: "o1",
    createdAt: new Date("2026-01-15T12:00:00.000Z"),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(moneyRepo.accountExists).mockResolvedValue(true);
  vi.mocked(moneyRepo.createMovement).mockImplementation(
    async (d) => movement(d as Partial<MoneyMovementData>),
  );
});

describe("Property: accountBalance invariants", () => {
  it("balance = initialBalance + incoming - outgoing (always)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1_000_000, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        (initial, incoming, outgoing) => {
          const result = accountBalance(initial, incoming, outgoing);
          const expected = roundMoney(initial + incoming - outgoing);
          expect(result).toBe(expected);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("no incoming/outgoing → balance equals initialBalance", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1_000_000, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        (initial) => {
          expect(accountBalance(initial, 0, 0)).toBe(roundMoney(initial));
        },
      ),
    );
  });

  it("incoming increases balance, outgoing decreases it", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        (initial, delta) => {
          const withIncoming = accountBalance(initial, delta, 0);
          const withOutgoing = accountBalance(initial, 0, delta);
          expect(withIncoming).toBeGreaterThanOrEqual(roundMoney(initial));
          expect(withOutgoing).toBeLessThanOrEqual(roundMoney(initial));
        },
      ),
    );
  });

  it("result is always rounded to 2 decimal places", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1_000_000, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        (initial, incoming, outgoing) => {
          const result = accountBalance(initial, incoming, outgoing);
          const rounded = Math.round(result * 100) / 100;
          expect(result).toBe(rounded);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("Property: movement validation invariants", () => {
  it("amount <= 0 is always rejected", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: -10_000, max: 0, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          await expect(
            createMovement(owner, { toAccountId: "a1", amount }),
          ).rejects.toThrow();
        },
      ),
      { numRuns: 50 },
    );
  });

  it("fromAccountId === toAccountId is always rejected", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 50 }),
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (accountId, amount) => {
          await expect(
            createMovement(owner, { fromAccountId: accountId, toAccountId: accountId, amount }),
          ).rejects.toThrow();
        },
      ),
      { numRuns: 50 },
    );
  });

  it("missing both fromAccountId and toAccountId is always rejected", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          await expect(
            createMovement(owner, { amount }),
          ).rejects.toThrow();
        },
      ),
      { numRuns: 50 },
    );
  });

  it("valid movement with positive amount always succeeds", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          const mv = await createMovement(owner, { toAccountId: "a1", amount });
          expect(mv.amount).toBe(amount);
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe("Property: every movement mutation produces exactly one audit record", () => {
  it("createMovement always records audit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          const auditMock = vi.mocked(recordAudit);
          const callsBefore = auditMock.mock.calls.length;
          await createMovement(owner, { toAccountId: "a1", amount });
          const callsAfter = auditMock.mock.calls.length;
          expect(callsAfter - callsBefore).toBe(1);
          expect(auditMock.mock.calls[callsAfter - 1][0]).toMatchObject({
            action: "money_movement.created",
          });
        },
      ),
      { numRuns: 50 },
    );
  });

  it("deleteMovement always records audit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 36 }),
        async (id) => {
          vi.mocked(moneyRepo.findMovementById).mockResolvedValue(movement({ id }));
          vi.mocked(moneyRepo.softDeleteMovement).mockResolvedValue(
            movement({ id, deletedAt: new Date() }),
          );
          const auditMock = vi.mocked(recordAudit);
          const callsBefore = auditMock.mock.calls.length;
          await deleteMovement(owner, id);
          const callsAfter = auditMock.mock.calls.length;
          expect(callsAfter - callsBefore).toBe(1);
          expect(auditMock.mock.calls[callsAfter - 1][0]).toMatchObject({
            action: "money_movement.deleted",
          });
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe("Property: member never has access to money operations", () => {
  it("member cannot create movement regardless of input", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          await expect(
            createMovement(member, { toAccountId: "a1", amount }),
          ).rejects.toBeInstanceOf(PermissionDeniedError);
        },
      ),
      { numRuns: 20 },
    );
  });
});

describe("Property: soft delete preserves movement data", () => {
  it("soft-deleted movement has deletedAt set but other fields intact", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0.01, max: 100_000, noNaN: true, noDefaultInfinity: true }),
        async (amount) => {
          const original = movement({ amount });
          vi.mocked(moneyRepo.findMovementById).mockResolvedValue(original);
          vi.mocked(moneyRepo.softDeleteMovement).mockResolvedValue({
            ...original,
            deletedAt: new Date("2026-06-01T00:00:00.000Z"),
          });
          const deleted = await deleteMovement(owner, original.id);
          expect(deleted.deletedAt).not.toBeNull();
          expect(deleted.amount).toBe(original.amount);
          expect(deleted.toAccountId).toBe(original.toAccountId);
          expect(deleted.fromAccountId).toBe(original.fromAccountId);
        },
      ),
      { numRuns: 50 },
    );
  });
});
