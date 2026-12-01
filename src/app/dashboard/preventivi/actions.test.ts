import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";

// `redirect` di Next lancia una NEXT_REDIRECT: ciò che sta dopo non gira mai.
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/quotes/quote.service", () => ({
  archiveQuote: vi.fn(),
  changeQuoteStatus: vi.fn(),
  createQuote: vi.fn(),
  duplicateQuote: vi.fn(),
  generateQuotePdfDocument: vi.fn(),
  updateQuote: vi.fn(),
  updateQuoteDocument: vi.fn(),
}));
vi.mock("@/modules/quotes/quote-version.service", () => ({
  consumeQuoteVersionRateLimit: vi.fn(),
  createQuoteVersion: vi.fn(),
  regenerateVersionPdf: vi.fn(),
}));
vi.mock("@/modules/quotes/quote.permissions", () => ({
  canManageQuotes: vi.fn(() => true),
}));

import { requireUser } from "@/lib/auth";
import { createQuote, duplicateQuote } from "@/modules/quotes/quote.service";
import { createQuoteAction, duplicateQuoteAction } from "./actions";
import { NotFoundError } from "@/lib/errors";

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

describe("createQuoteAction", () => {
  it("inoltra il projectId del form al service", async () => {
    vi.mocked(createQuote).mockResolvedValue({ id: "q1" } as never);

    await expect(
      createQuoteAction(
        {},
        form({ clientId: "c1", projectId: "p1", lines: "[]" }),
      ),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(createQuote).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ projectId: "p1" }),
    );
  });
});

describe("duplicateQuoteAction", () => {
  it("ritorna l'id della copia", async () => {
    vi.mocked(duplicateQuote).mockResolvedValue({ id: "q2" } as never);
    await expect(duplicateQuoteAction("q1")).resolves.toEqual({ ok: true, id: "q2" });
  });

  it("ritorna l'errore se il service lancia", async () => {
    vi.mocked(duplicateQuote).mockRejectedValue(new NotFoundError("Preventivo non trovato"));
    const res = await duplicateQuoteAction("q1");
    expect(res).toEqual({ ok: false, error: "Preventivo non trovato" });
  });
});
