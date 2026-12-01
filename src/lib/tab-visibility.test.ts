// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepOpenWhileVisible } from "./tab-visibility";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("keepOpenWhileVisible", () => {
  it("apre subito se la tab è visibile", () => {
    const open = vi.fn();
    const stop = keepOpenWhileVisible(open, vi.fn());
    expect(open).toHaveBeenCalledTimes(1);
    stop();
  });

  it("non apre una tab nata in background finché non diventa visibile", () => {
    visibility = "hidden";
    const open = vi.fn();
    const stop = keepOpenWhileVisible(open, vi.fn());
    expect(open).not.toHaveBeenCalled();

    setVisibility("visible");
    expect(open).toHaveBeenCalledTimes(1);
    stop();
  });

  it("chiude dopo 10s di tab nascosta e riapre quando torna visibile", () => {
    const open = vi.fn();
    const close = vi.fn();
    const stop = keepOpenWhileVisible(open, close);

    setVisibility("hidden");
    vi.advanceTimersByTime(9_999);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    expect(open).toHaveBeenCalledTimes(2);
    stop();
  });

  it("non chiude se la tab torna visibile entro 10s", () => {
    const close = vi.fn();
    const stop = keepOpenWhileVisible(vi.fn(), close);

    setVisibility("hidden");
    vi.advanceTimersByTime(5_000);
    setVisibility("visible");
    vi.advanceTimersByTime(20_000);
    expect(close).not.toHaveBeenCalled();
    stop();
  });

  it("allo stop chiude e smette di reagire alla visibilità", () => {
    const open = vi.fn();
    const close = vi.fn();
    const stop = keepOpenWhileVisible(open, close);

    stop();
    expect(close).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    setVisibility("visible");
    vi.advanceTimersByTime(20_000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
