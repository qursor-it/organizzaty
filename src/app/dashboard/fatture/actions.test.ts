import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { ConflictError, ValidationError } from "@/lib/errors";

// `redirect` di Next lancia una NEXT_REDIRECT: ciò che sta dopo non gira mai.
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/modules/invoices/invoice.service", () => ({
  archiveInvoice: vi.fn(),
  changeInvoiceStatus: vi.fn(),
  createInvoice: vi.fn(),
  createInvoiceFromQuote: vi.fn(),
  getInvoice: vi.fn(),
  linkQuoteToInvoice: vi.fn(),
  updateInvoice: vi.fn(),
}));
vi.mock("@/modules/payments/payment.service", () => ({
  markInvoicePaidWithPayment: vi.fn(),
  registerInvoicePayment: vi.fn(),
}));

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createInvoice, createInvoiceFromQuote } from "@/modules/invoices/invoice.service";
import { markInvoicePaidWithPayment, registerInvoicePayment } from "@/modules/payments/payment.service";
import {
  createInvoiceAction,
  createInvoiceFromQuoteAction,
  markInvoicePaidWithPaymentAction,
  registerInvoicePaymentAction,
} from "./actions";

const owner = { id: "o1", name: "Owner", email: "o@test.it", role: Role.owner, isActive: true, isServiceAccount: false, organizationId: "default-organization", moduleAccess: {} };

function form(quoteId: string) {
  const fd = new FormData();
  fd.set("quoteId", quoteId);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUser).mockResolvedValue(owner);
});

describe("createInvoiceAction", () => {
  it("inoltra il projectId del form al service", async () => {
    vi.mocked(createInvoice).mockResolvedValue({ id: "inv1" } as never);
    const fd = new FormData();
    fd.set("clientId", "c1");
    fd.set("projectId", "p1");
    fd.set("lines", "[]");

    await expect(createInvoiceAction({}, fd)).rejects.toThrow("NEXT_REDIRECT");

    expect(createInvoice).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ projectId: "p1" }),
    );
  });
});

describe("createInvoiceFromQuoteAction", () => {
  it("invalida preventivo, lista preventivi e lista fatture prima del redirect", async () => {
    vi.mocked(createInvoiceFromQuote).mockResolvedValue({ id: "inv1" } as never);

    await expect(createInvoiceFromQuoteAction(form("q1"))).rejects.toThrow("NEXT_REDIRECT");

    // Senza revalidate la Router Cache client (staleTimes.dynamic) rimostra il
    // preventivo "Accettato" con "Crea fattura" ancora visibile per 30s.
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard/preventivi/q1");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard/preventivi");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard/fatture");
    expect(redirect).toHaveBeenCalledWith("/dashboard/fatture/inv1");

    // redirect() lancia: le invalidazioni devono precederlo per avere effetto.
    const lastRevalidate = Math.max(...vi.mocked(revalidatePath).mock.invocationCallOrder);
    const redirectOrder = vi.mocked(redirect).mock.invocationCallOrder[0];
    expect(lastRevalidate).toBeLessThan(redirectOrder);
  });

  it("se il service rifiuta non invalida nulla e non reindirizza", async () => {
    vi.mocked(createInvoiceFromQuote).mockRejectedValue(
      new ConflictError("Solo i preventivi accettati possono diventare fattura"),
    );

    await expect(createInvoiceFromQuoteAction(form("q1"))).rejects.toBeInstanceOf(ConflictError);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("registerInvoicePaymentAction", () => {
  function payment(fields: Record<string, string>) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  }

  it("passa al service la fattura e i soli dati dell'incasso", async () => {
    const res = await registerInvoicePaymentAction(
      {},
      payment({
        invoiceId: "i1",
        clientId: "altro-cliente",
        amount: "4587.20",
        toAccountId: "a1",
        paymentDate: "2026-09-12",
        method: "bank_transfer",
        notes: "Acconto 40%",
      }),
    );

    expect(res).toEqual({ success: "Incasso registrato" });
    const [actor, invoiceId, input] = vi.mocked(registerInvoicePayment).mock.calls[0];
    expect([actor, invoiceId]).toEqual([owner, "i1"]);
    // Il cliente viene dalla fattura, mai dal form.
    expect(input).not.toHaveProperty("clientId");
    expect(input).toMatchObject({ amount: "4587.20", toAccountId: "a1", notes: "Acconto 40%" });
  });

  it("inoltra i campi dell'accantonamento tasse così come arrivano", async () => {
    await registerInvoicePaymentAction(
      {},
      payment({
        invoiceId: "i1",
        amount: "100",
        taxPercent: "15",
        taxAccountId: "t1",
        includeMarcaDaBollo: "1",
      }),
    );

    expect(vi.mocked(registerInvoicePayment).mock.calls[0][2]).toMatchObject({
      taxPercent: "15",
      taxAccountId: "t1",
      includeMarcaDaBollo: true,
    });
  });

  it("un errore del service torna come messaggio da mostrare accanto al bottone", async () => {
    vi.mocked(registerInvoicePayment).mockRejectedValue(
      new ValidationError("L'importo supera quanto resta da incassare (€ 10,00)"),
    );

    const res = await registerInvoicePaymentAction({}, payment({ invoiceId: "i1", amount: "20" }));

    expect(res.error).toBe("L'importo supera quanto resta da incassare (€ 10,00)");
  });
});

describe("markInvoicePaidWithPaymentAction", () => {
  it("legge il form e delega tutto al service", async () => {
    const fd = new FormData();
    fd.set("id", "i1");
    fd.set("createPayment", "1");
    fd.set("toAccountId", "a1");
    fd.set("taxPercent", "15");
    fd.set("taxAccountId", "t1");

    const res = await markInvoicePaidWithPaymentAction({}, fd);

    expect(res).toEqual({ success: "Fattura segnata come pagata" });
    expect(markInvoicePaidWithPayment).toHaveBeenCalledWith(owner, "i1", {
      createPayment: true,
      toAccountId: "a1",
      taxPercent: "15",
      taxAccountId: "t1",
      includeMarcaDaBollo: false,
    });
  });

  it("un rifiuto del service torna come messaggio", async () => {
    vi.mocked(markInvoicePaidWithPayment).mockRejectedValue(new ValidationError("Conto non valido"));

    const res = await markInvoicePaidWithPaymentAction({}, new FormData());

    expect(res.error).toBe("Conto non valido");
  });
});
