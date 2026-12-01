import { describe, expect, it } from "vitest";
import { blockAllNetwork } from "./browser";

/**
 * Il resto di browser.ts (avvio di Chromium, singleton, timeout) vive dietro
 * `playwright-core` e si prova su un sidecar vero con `scripts/pdf-smoke.mjs`
 * — che include il caso del documento con un'immagine remota. Qui si prova la
 * sola regola di sicurezza, l'unica parte decidibile senza un browser: il
 * documento in stampa non ha rete.
 */

type Decision = "abort" | "nessuna";

/**
 * Fake del `BrowserContext` di Playwright ridotto a `route()`: registra i
 * pattern installati e permette di far passare un URL dalla rotta come farebbe
 * Chromium, riportando come la richiesta è stata chiusa.
 */
function fakeContext(abortFails = false) {
  const patterns: string[] = [];
  const handlers: ((route: { abort: () => Promise<void> }) => void)[] = [];

  return {
    patterns,
    route(pattern: string, handler: (route: { abort: () => Promise<void> }) => void) {
      patterns.push(pattern);
      handlers.push(handler);
      return Promise.resolve();
    },
    dispatch(): Decision {
      let decision: Decision = "nessuna";
      for (const handler of handlers) {
        handler({
          abort: () => {
            decision = "abort";
            return abortFails
              ? Promise.reject(new Error("Target page, context or browser has been closed"))
              : Promise.resolve();
          },
        });
      }
      return decision;
    },
  };
}

describe("blockAllNetwork", () => {
  it("installa sul context una sola rotta, che copre ogni URL e abortisce", async () => {
    const context = fakeContext();

    await blockAllNetwork(context);

    // Il glob è scritto a mano di proposito: è il pattern che Playwright fa
    // combaciare con qualunque URL, ed è ciò che rende il blocco totale.
    expect(context.patterns).toEqual(["**/*"]);
    expect(context.dispatch()).toBe("abort");
  });

  it("un abort che fallisce (context già chiuso) non propaga l'errore", async () => {
    // Node abbatte il processo su una rejection non gestita: senza il catch
    // interno, una richiesta ancora in volo alla chiusura del context in
    // timeout tirerebbe giù il sidecar. Vitest fa fallire il file se la
    // rejection sfugge.
    const context = fakeContext(true);

    await blockAllNetwork(context);

    expect(context.dispatch()).toBe("abort");
    await new Promise((resolve) => setImmediate(resolve));
  });
});
