import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/expenses/expense.service", () => ({
  archiveExpense: vi.fn(),
  changeExpenseStatus: vi.fn(),
  createCategory: vi.fn(),
  createExpense: vi.fn(),
  updateCategory: vi.fn(),
  updateExpense: vi.fn(),
}));

import { requireUser } from "@/lib/auth";
import { createExpense } from "@/modules/expenses/expense.service";
import { createExpenseAction } from "./actions";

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

describe("createExpenseAction", () => {
  it("inoltra projectId e clientId del form al service", async () => {
    vi.mocked(createExpense).mockResolvedValue({ id: "e1" } as never);

    await createExpenseAction(
      {},
      form({
        description: "Hosting",
        amount: "10",
        paidFromAccountId: "acc1",
        projectId: "p1",
        clientId: "c1",
      }),
    );

    expect(createExpense).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ projectId: "p1", clientId: "c1" }),
    );
  });
});
