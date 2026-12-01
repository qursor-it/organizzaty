import { describe, it, expect } from "vitest";
import {
  resolveMovementCounterpart,
  type CounterpartMaps,
  type MovementLinks,
} from "./money.counterpart";

/** Anagrafica di prova: una fattura del cliente "Acme", pagata da un pagamento. */
function maps(over: Partial<CounterpartMaps> = {}): CounterpartMaps {
  return {
    payments: new Map([["pay1", { invoiceId: "inv1", clientId: "cli2" }]]),
    invoices: new Map([["inv1", { number: "2026/001", clientId: "cli1" }]]),
    clientNames: new Map([
      ["cli1", "Acme SRL"],
      ["cli2", "Beta SNC"],
    ]),
    ...over,
  };
}

function movement(over: Partial<MovementLinks> = {}): MovementLinks {
  return { invoiceId: null, clientId: null, paymentId: null, ...over };
}

describe("resolveMovementCounterpart", () => {
  it.each([
    ["collegata direttamente", { invoiceId: "inv1" }],
    ["collegata tramite il pagamento", { paymentId: "pay1" }],
  ])("trova la fattura %s e il suo cliente", (_caso, links) => {
    expect(resolveMovementCounterpart(movement(links), maps())).toEqual({
      invoice: { id: "inv1", number: "2026/001" },
      clientName: "Acme SRL",
    });
  });

  it("il cliente della fattura vince su quello del movimento", () => {
    // La fattura è il dato più preciso: è a quel cliente che è stata emessa.
    const out = resolveMovementCounterpart(
      movement({ invoiceId: "inv1", clientId: "cli2" }),
      maps(),
    );
    expect(out.clientName).toBe("Acme SRL");
  });

  it.each([
    ["dal movimento", { clientId: "cli2" }],
    ["dal pagamento", { paymentId: "pay1" }],
  ])("senza fattura il nome del cliente arriva %s", (_caso, links) => {
    const out = resolveMovementCounterpart(movement(links), {
      ...maps(),
      invoices: new Map(),
    });
    expect(out).toEqual({ invoice: null, clientName: "Beta SNC" });
  });

  it("movimento senza collegamenti: nessuna fattura e nessun cliente", () => {
    expect(resolveMovementCounterpart(movement(), maps())).toEqual({
      invoice: null,
      clientName: null,
    });
  });

  it("fattura cancellata: niente link, ma il cliente si trova lo stesso", () => {
    // Il repository esclude le fatture soft-deleted dalla mappa.
    const out = resolveMovementCounterpart(
      movement({ invoiceId: "inv1", clientId: "cli2" }),
      { ...maps(), invoices: new Map() },
    );
    expect(out).toEqual({ invoice: null, clientName: "Beta SNC" });
  });
});
