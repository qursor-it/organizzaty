import { describe, expect, it } from "vitest";
import type { QuoteStatus } from "@/generated/prisma/client";
import { effortSummary, quoteNextStep, quoteSteps, quoteValidity } from "./quote-metrics";

const NOW = new Date("2026-09-24T10:00:00Z");

describe("quoteValidity", () => {
  it("un preventivo in attesa conta i giorni alla scadenza", () => {
    expect(quoteValidity(new Date("2026-10-10T10:00:00Z"), "sent", NOW)).toEqual({
      kind: "upcoming",
      days: 16,
      soon: false,
    });
  });

  it("un preventivo accettato non ha più una validità che scade", () => {
    expect(quoteValidity(new Date("2026-09-01T10:00:00Z"), "accepted", NOW)).toEqual({
      kind: "closed",
    });
  });
});

describe("effortSummary", () => {
  it("somma le giornate e ricava la tariffa media sull'imponibile", () => {
    expect(effortSummary([{ effortDays: 4 }, { effortDays: null }, { effortDays: 6 }], 5000)).toEqual({
      days: 10,
      dailyRate: 500,
    });
  });

  it("senza stime non c'è tariffa", () => {
    expect(effortSummary([{ effortDays: null }], 5000)).toBeNull();
  });
});

describe("quoteSteps", () => {
  const dates = {
    createdAt: new Date("2026-09-01T10:00:00Z"),
    acceptedAt: new Date("2026-09-10T10:00:00Z"),
    rejectedAt: new Date("2026-09-11T10:00:00Z"),
    validUntil: new Date("2026-09-30T10:00:00Z"),
    invoicedAt: new Date("2026-09-12T10:00:00Z"),
  };

  it.each<[QuoteStatus, string]>([
    ["draft", "Bozza:current Inviato:todo Accettato:todo Fatturato:todo"],
    ["sent", "Bozza:done Inviato:current Accettato:todo Fatturato:todo"],
    ["accepted", "Bozza:done Inviato:done Accettato:current Fatturato:todo"],
    ["invoiced", "Bozza:done Inviato:done Accettato:done Fatturato:current"],
    ["rejected", "Bozza:done Inviato:done Rifiutato:current"],
    ["expired", "Bozza:done Inviato:done Scaduto:current"],
    ["cancelled", "Bozza:done Annullato:current"],
  ])("%s → %s", (status, atteso) => {
    const steps = quoteSteps(status, dates);
    expect(steps.map((s) => `${s.label}:${s.state}`).join(" ")).toBe(atteso);
  });

  it("l'esito fuori percorso porta il suo tono e la sua data", () => {
    const rifiutato = quoteSteps("rejected", dates).at(-1);
    expect(rifiutato).toMatchObject({ tone: "danger", date: dates.rejectedAt });
  });
});

describe("quoteNextStep", () => {
  it.each<[QuoteStatus, boolean, string | null, ReturnType<typeof quoteNextStep>]>([
    ["draft", true, null, { kind: "status", status: "sent", label: "Segna come inviato" }],
    ["sent", true, null, { kind: "status", status: "accepted", label: "Segna come accettato" }],
    ["accepted", true, null, { kind: "create-invoice" }],
    ["accepted", false, null, null],
    ["invoiced", true, "i1", { kind: "open-invoice", invoiceId: "i1" }],
    ["invoiced", true, null, null],
    ["rejected", true, null, null],
  ])("%s (fatture: %s, collegata: %s)", (status, canCreateInvoice, invoiceId, atteso) => {
    expect(quoteNextStep(status, { canCreateInvoice, invoiceId })).toEqual(atteso);
  });
});
