// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { flushPendingSaves, registerPendingSave } from "./pending-saves";

describe("salvataggi in sospeso", () => {
  it("il flush aspetta tutti i salvataggi registrati", async () => {
    let finished = 0;
    const slow = () => () => new Promise<void>((r) => setTimeout(() => (finished++, r()), 20));
    const offA = registerPendingSave(slow());
    const offB = registerPendingSave(slow());

    await flushPendingSaves();

    expect(finished).toBe(2);
    offA();
    offB();
  });

  it("un salvataggio fallito non ferma gli altri", async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    const offA = registerPendingSave(() => Promise.reject(new Error("rete giù")));
    const offB = registerPendingSave(ok);

    await expect(flushPendingSaves()).resolves.toBeUndefined();

    expect(ok).toHaveBeenCalledOnce();
    offA();
    offB();
  });

  it("tolto dal registro, non viene più chiamato", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    registerPendingSave(save)();

    await flushPendingSaves();

    expect(save).not.toHaveBeenCalled();
  });
});
