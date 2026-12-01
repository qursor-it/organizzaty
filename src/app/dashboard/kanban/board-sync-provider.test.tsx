// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { BoardSyncProvider } from "./board-sync-provider";

const refreshMock = vi.fn();
const router = { refresh: refreshMock };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  emitMessage(data: string) {
    this.onmessage?.({ data });
  }
  close() {
    this.closed = true;
  }
}

let visibility: DocumentVisibilityState = "visible";

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  refreshMock.mockClear();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

describe("BoardSyncProvider — tab in background", () => {
  it("chiude lo stream dopo 10s di tab nascosta", async () => {
    render(<BoardSyncProvider workspaceId="w1" />);
    const first = FakeEventSource.instances[0];

    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(first.closed).toBe(true);
  });

  it("alla riapertura aggiorna la board se nel frattempo e' cambiata", async () => {
    render(<BoardSyncProvider workspaceId="w1" />);
    act(() => FakeEventSource.instances[0].emitMessage("3"));

    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    act(() => setVisibility("visible"));
    expect(FakeEventSource.instances).toHaveLength(2);

    act(() => FakeEventSource.instances[1].emitMessage("5"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });
});
