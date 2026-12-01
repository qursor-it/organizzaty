import { describe, expect, it } from "vitest";
import {
  collectionHeadline,
  invoiceCollectActions,
  invoiceCollection,
  invoiceDue,
} from "./invoice-metrics";

const NOW = new Date("2026-09-24T10:00:00Z");

describe("invoiceDue", () => {
  it("una fattura emessa conta i giorni alla scadenza", () => {
    expect(invoiceDue(new Date("2026-10-05T10:00:00Z"), "issued", NOW)).toEqual({
      kind: "upcoming",
      days: 11,
      soon: false,
    });
  });

  it.each(["paid", "cancelled"] as const)("una fattura %s non ha più scadenza", (status) => {
    expect(invoiceDue(new Date("2026-09-01T10:00:00Z"), status, NOW)).toEqual({ kind: "closed" });
  });
});

describe("invoiceCollection", () => {
  it("acconto ricevuto e saldo atteso: residuo e due segmenti di barra", () => {
    expect(
      invoiceCollection({ totalAmount: 1000, paidAmount: 400 }, [
        { status: "received", amount: 400 },
        { status: "expected", amount: 600 },
      ]),
    ).toEqual({
      total: 1000,
      received: 400,
      residual: 600,
      expected: 600,
      receivedPercent: 40,
      expectedPercent: 60,
    });
  });

  it("un atteso oltre il residuo non allunga la barra oltre il totale", () => {
    const c = invoiceCollection({ totalAmount: 1000, paidAmount: 700 }, [
      { status: "expected", amount: 600 },
    ]);
    expect([c.residual, c.expected, c.expectedPercent]).toEqual([300, 300, 30]);
  });

  it("pagata oltre il totale: residuo zero, barra piena e non oltre", () => {
    const c = invoiceCollection({ totalAmount: 1000, paidAmount: 1002 }, []);
    expect([c.residual, c.receivedPercent, c.expectedPercent]).toEqual([0, 100, 0]);
  });
});

describe("invoiceCollectActions", () => {
  it.each([
    ["issued", 0, 1000, { canRegister: true, canMarkPaid: true }],
    // Dopo un acconto «Segna come pagata» conterebbe due volte l'incassato.
    ["issued", 400, 600, { canRegister: true, canMarkPaid: false }],
    // Da bozza non si passa a «Pagata»: solo l'incasso.
    ["draft", 0, 1000, { canRegister: true, canMarkPaid: false }],
    ["paid", 1000, 0, { canRegister: false, canMarkPaid: false }],
    ["cancelled", 0, 1000, { canRegister: false, canMarkPaid: false }],
  ] as const)("%s, incassati %d, residuo %d", (status, received, residual, atteso) => {
    expect(invoiceCollectActions(status, { received, residual })).toEqual(atteso);
  });
});

describe("collectionHeadline", () => {
  it.each([
    ["issued", 400, 600, { kind: "open", amount: 600 }],
    ["issued", 1000, 0, { kind: "settled", amount: 1000 }],
    // Segnata pagata a mano, senza incassi registrati: non è «da incassare».
    ["paid", 0, 1000, { kind: "marked-paid", amount: 1000, received: 0 }],
  ] as const)("%s, incassati %d, residuo %d", (status, received, residual, atteso) => {
    expect(collectionHeadline(status, { total: 1000, received, residual })).toEqual(atteso);
  });
});
