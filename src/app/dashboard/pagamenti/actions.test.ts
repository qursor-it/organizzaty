import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { InvalidStateTransitionError } from "@/lib/errors";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/payments/payment.service", () => ({
  archivePayment: vi.fn(),
  createPayment: vi.fn(),
  receiveExpectedPayment: vi.fn(),
  updatePayment: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { receiveExpectedPayment } from "@/modules/payments/payment.service";
import { receiveExpectedPaymentAction } from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("receiveExpectedPaymentAction", () => {
  it("passa al service l'incasso, il conto e la data", async () => {
    const res = await receiveExpectedPaymentAction(
      {},
      form({
        id: "p9",
        toAccountId: "acc1",
        paymentDate: "2026-10-05",
        amount: "999",
        taxPercent: "10",
        taxAccountId: "t1",
      }),
    );

    expect(res).toEqual({ success: "Incasso segnato come ricevuto" });
    // L'importo è quello dell'incasso atteso: dal form non passa.
    expect(receiveExpectedPayment).toHaveBeenCalledWith(owner, "p9", {
      toAccountId: "acc1",
      paymentDate: "2026-10-05",
      taxPercent: "10",
      taxAccountId: "t1",
      includeMarcaDaBollo: false,
    });
  });

  it("un rifiuto del service torna come messaggio da mostrare nel dialog", async () => {
    vi.mocked(receiveExpectedPayment).mockRejectedValue(
      new InvalidStateTransitionError("Solo un incasso atteso si può segnare come ricevuto"),
    );

    const res = await receiveExpectedPaymentAction({}, form({ id: "p9", toAccountId: "acc1" }));

    expect(res.error).toBe("Solo un incasso atteso si può segnare come ricevuto");
  });
});
