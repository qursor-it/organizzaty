// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearNoteDraft, keepNoteDraft, readNoteDraft } from "./note-draft";

afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("bozza di una nota lasciata prima del salvataggio", () => {
  it("si rilegge alla riapertura, e sparisce quando la si toglie", () => {
    keepNoteDraft("n1", { title: "Titolo", content: "<p>riga</p>" });

    expect(readNoteDraft("n1")).toEqual({ title: "Titolo", content: "<p>riga</p>" });
    expect(readNoteDraft("n2")).toBeNull();

    clearNoteDraft("n1");
    expect(readNoteDraft("n1")).toBeNull();
  });

  it("dopo un minuto non vale più: il server può avere di meglio", () => {
    vi.useFakeTimers();
    keepNoteDraft("n1", { title: "Titolo" });
    vi.advanceTimersByTime(61_000);

    expect(readNoteDraft("n1")).toBeNull();
  });

  it("senza sessionStorage non si rompe niente", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloccato");
    });
    expect(() => keepNoteDraft("n1", { title: "Titolo" })).not.toThrow();
    spy.mockRestore();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloccato");
    });
    expect(readNoteDraft("n1")).toBeNull();
    vi.restoreAllMocks();
  });
});
