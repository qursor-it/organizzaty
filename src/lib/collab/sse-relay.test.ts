import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));

import { createSseRelayResponse } from "./sse-relay";

const decoder = new TextDecoder();

/** Long-poll del sidecar che non risponde finché la richiesta non viene abortita. */
function hangUntilAborted(init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("aborted", "AbortError")),
    );
  });
}

/** Legge il prossimo chunk senza bloccare il test se non arriva mai. */
function nextChunk(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const box: { text?: string } = {};
  void reader.read().then((r) => {
    if (r.value) box.text = decoder.decode(r.value);
  });
  return box;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("COLLAB_INTERNAL_URL", "http://collab.test");
  vi.stubEnv("AUTH_SECRET", "secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("createSseRelayResponse", () => {
  it("scrive un keepalive prima del timeout di inattività del proxy (60s) se la revisione non cambia", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) =>
        url.includes("/revisions/wait")
          ? hangUntilAborted(init)
          : Promise.resolve(new Response(JSON.stringify({ "board:w1": 4 }))),
      ),
    );
    const reader = createSseRelayResponse("board:w1").body!.getReader();
    const baseline = nextChunk(reader);
    await vi.advanceTimersByTimeAsync(0);
    expect(baseline.text).toBe("data: 4\n\n");

    const next = nextChunk(reader);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(next.text).toBe(": ping\n\n");

    await reader.cancel();
  });

  it("scrive un keepalive anche se il sidecar non risponde alla baseline", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => hangUntilAborted(init)));
    const reader = createSseRelayResponse("board:w1").body!.getReader();

    const first = nextChunk(reader);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(first.text).toBe(": ping\n\n");

    await reader.cancel();
  });

  it("non lascia timer attivi dopo la chiusura dello stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) =>
        url.includes("/revisions/wait")
          ? hangUntilAborted(init)
          : Promise.resolve(new Response(JSON.stringify({ "board:w1": 1 }))),
      ),
    );
    const reader = createSseRelayResponse("board:w1").body!.getReader();
    await vi.advanceTimersByTimeAsync(0);

    await reader.cancel();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
