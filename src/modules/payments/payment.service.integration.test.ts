import { afterEach, describe, expect, it, TEST_ORGANIZATION_ID } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { prisma, platformDb } from "@/lib/db";
import type { AuthUser } from "@/lib/permissions";
import { updatePayment } from "./payment.service";

/**
 * Integration test: la sostituzione del movimento in updatePayment
 * (deleteMovement → createAutoMovement → setMovementId → recompute) è
 * transazionale. Se la create del nuovo movimento fallisce, il vecchio
 * movimento NON deve risultare soft-deleted: prima della transazione un
 * crash a metà perdeva il movimento e corrompeva i saldi.
 *
 * DB condiviso: si creano solo le righe necessarie e si cancellano per id.
 */

let userId: string | undefined;
let clientId: string | undefined;
let paymentId: string | undefined;
let movementId: string | undefined;

afterEach(async () => {
  if (paymentId) {
    await prisma.auditLog.deleteMany({ where: { entityId: paymentId } });
    await prisma.payment.deleteMany({ where: { id: paymentId } });
  }
  if (movementId) {
    await prisma.auditLog.deleteMany({ where: { entityId: movementId } });
    await prisma.moneyMovement.deleteMany({ where: { id: movementId } });
  }
  if (clientId) await prisma.client.deleteMany({ where: { id: clientId } });
  if (userId) await platformDb.user.deleteMany({ where: { id: userId } });
  userId = clientId = paymentId = movementId = undefined;
});

describe("updatePayment — sostituzione movimento transazionale", () => {
  it("se la create del nuovo movimento fallisce, il vecchio resta vivo (rollback)", async () => {
    const user = await platformDb.user.create({
      data: {
        name: "ZIntegTest Owner Pagamenti",
        email: `zinteg-pay-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`,
        memberships: { create: { organizationId: TEST_ORGANIZATION_ID, role: Role.owner } },
      },
    });
    userId = user.id;
    const actor: AuthUser = { id: user.id, role: Role.owner, isActive: true };

    const client = await prisma.client.create({
      data: { name: "ZIntegTest Cliente Pagamenti" },
    });
    clientId = client.id;

    // Il movimento punta a un conto INESISTENTE (nessuna FK sul campo): la
    // ricreazione col nuovo importo fallirà sul controllo accountExists
    // dentro la transazione, DOPO il soft delete del vecchio movimento.
    const movement = await prisma.moneyMovement.create({
      data: {
        toAccountId: `zinteg-fake-acc-${Date.now()}`,
        amount: 100,
        clientId: client.id,
      },
    });
    movementId = movement.id;

    const payment = await prisma.payment.create({
      data: {
        clientId: client.id,
        amount: 100,
        status: "received",
        moneyMovementId: movement.id,
      },
    });
    paymentId = payment.id;

    await expect(updatePayment(actor, payment.id, { amount: 150 })).rejects.toThrow();

    // Rollback: il vecchio movimento non è soft-deleted ed è ancora agganciato.
    const movementAfter = await prisma.moneyMovement.findUnique({
      where: { id: movement.id },
    });
    expect(movementAfter).not.toBeNull();
    expect(movementAfter?.deletedAt).toBeNull();
    const paymentAfter = await prisma.payment.findUnique({
      where: { id: payment.id },
    });
    expect(paymentAfter?.moneyMovementId).toBe(movement.id);
  });
});
