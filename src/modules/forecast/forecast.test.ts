import { describe, it, expect } from "vitest";
import { computeForecast } from "./forecast.calc";
import type { ForecastInputs, ForecastOptions } from "./forecast.types";

const now = new Date("2026-01-15T00:00:00Z");

const baseOpts: ForecastOptions = {
  months: 3,
  includeInvoices: true,
  includeExpectedPayments: true,
  includeOpenQuotes: false,
  includeFixedCosts: true,
  includeRecurringIncomes: true,
  excludeTaxAccounts: false,
};

function inputs(over: Partial<ForecastInputs> = {}): ForecastInputs {
  return {
    startingBalance: 1000,
    invoices: [],
    expectedPayments: [],
    openQuotes: [],
    fixedCosts: [],
    recurringIncomes: [],
    ...over,
  };
}

describe("computeForecast", () => {
  it("senza flussi il saldo resta costante", () => {
    const r = computeForecast(inputs(), baseOpts, now);
    expect(r.months).toHaveLength(3);
    expect(r.months[0].startBalance).toBe(1000);
    expect(r.months[2].endBalance).toBe(1000);
  });

  it("una fattura nel mese aumenta gli inflows e il saldo finale", () => {
    const r = computeForecast(
      inputs({ invoices: [{ id: "i1", amount: 500, date: new Date("2026-02-10") }] }),
      baseOpts,
      now,
    );
    expect(r.months[1].inflows).toBe(500);
    expect(r.months[1].endBalance).toBe(1500);
    expect(r.months[2].endBalance).toBe(1500);
  });

  it("date passate confluiscono nel primo mese", () => {
    const r = computeForecast(
      inputs({ invoices: [{ id: "i1", amount: 200, date: new Date("2025-12-01") }] }),
      baseOpts,
      now,
    );
    expect(r.months[0].inflows).toBe(200);
  });

  it("i costi fissi compaiono per intero nel mese in cui scadono davvero", () => {
    const r = computeForecast(
      inputs({
        fixedCosts: [
          { amount: 1200, frequency: "annual", startDate: new Date("2026-02-01"), endDate: null },
        ],
      }),
      baseOpts,
      now,
    );
    expect(r.months[0].outflows).toBe(0);
    expect(r.months[1].outflows).toBe(1200);
    expect(r.months[0].endBalance).toBe(1000);
    expect(r.months[1].endBalance).toBe(-200);
    expect(r.months[2].endBalance).toBe(-200);
  });

  it("un incasso ricorrente aumenta gli inflows nel mese in cui è dovuto", () => {
    const r = computeForecast(
      inputs({
        recurringIncomes: [
          { amount: 300, frequency: "monthly", startDate: new Date("2026-01-01"), endDate: null },
        ],
      }),
      baseOpts,
      now,
    );
    expect(r.months[0].inflows).toBe(300);
    expect(r.months[2].endBalance).toBe(1900);
  });

  it("le sorgenti disattivate non contribuiscono (incassi ricorrenti e fatture)", () => {
    const senzaRicorrenti = computeForecast(
      inputs({
        recurringIncomes: [
          { amount: 300, frequency: "monthly", startDate: new Date("2026-01-01"), endDate: null },
        ],
      }),
      { ...baseOpts, includeRecurringIncomes: false },
      now,
    );
    expect(senzaRicorrenti.months[0].inflows).toBe(0);

    const senzaFatture = computeForecast(
      inputs({ invoices: [{ id: "i1", amount: 500, date: new Date("2026-02-10") }] }),
      { ...baseOpts, includeInvoices: false },
      now,
    );
    expect(senzaFatture.months[1].inflows).toBe(0);
  });

  it("anti-doppio conteggio: copertura totale (non duplica) e copertura parziale (residuo fattura + pagamento)", () => {
    const coperturaTotale = computeForecast(
      inputs({
        invoices: [{ id: "i1", amount: 500, date: new Date("2026-01-10") }],
        expectedPayments: [
          { amount: 500, date: new Date("2026-01-20"), invoiceId: "i1" },
        ],
      }),
      baseOpts,
      now,
    );
    // Senza l'anti-doppio conteggio sarebbe 1000 (500 fattura + 500 pagamento).
    expect(coperturaTotale.months[0].inflows).toBe(500);

    const coperturaParziale = computeForecast(
      inputs({
        invoices: [{ id: "i1", amount: 500, date: new Date("2026-01-10") }],
        expectedPayments: [
          { amount: 200, date: new Date("2026-01-20"), invoiceId: "i1" },
        ],
      }),
      baseOpts,
      now,
    );
    // 300 residuo fattura (500 - 200 già coperti dal pagamento) + 200 pagamento = 500.
    expect(coperturaParziale.months[0].inflows).toBe(500);
  });

  it("senza anti-doppio conteggio se una delle due sorgenti è disattivata", () => {
    const r = computeForecast(
      inputs({
        invoices: [{ id: "i1", amount: 500, date: new Date("2026-01-10") }],
        expectedPayments: [
          { amount: 500, date: new Date("2026-01-20"), invoiceId: "i1" },
        ],
      }),
      { ...baseOpts, includeExpectedPayments: false },
      now,
    );
    expect(r.months[0].inflows).toBe(500);
  });

  it("rileva i mesi con saldo negativo", () => {
    const r = computeForecast(
      inputs({
        startingBalance: 50,
        fixedCosts: [
          { amount: 100, frequency: "monthly", startDate: null, endDate: null },
        ],
      }),
      baseOpts,
      now,
    );
    expect(r.months[0].endBalance).toBe(-50);
    expect(r.months[0].negative).toBe(true);
  });
});
