// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { useCollabSession } from "./collab-session";

/**
 * Il costruttore di HocuspocusProvider apre una WebSocket reale: mock che
 * cattura solo le opzioni (in particolare il callback `token`), per verificare
 * il protocollo di autenticazione senza rete.
 */
type ProviderOptions = {
  token: () => Promise<string>;
  name: string;
};
const providerInstances: ProviderOptions[] = [];
vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProvider: class {
    constructor(options: ProviderOptions) {
      providerInstances.push(options);
    }
    on() {}
    disconnect() {}
    destroy() {}
  },
}));
vi.mock("@/components/editor/collab-ws-url", () => ({
  collabWsUrl: () => "ws://localhost:9999/collab",
}));

let fetchCount = 0;
beforeEach(() => {
  fetchCount = 0;
  providerInstances.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      fetchCount += 1;
      return {
        ok: true,
        json: async () => ({
          data: {
            ticket: `tkt-${fetchCount}`,
            user: { id: "u1", name: "Utente", color: "#aabbcc" },
          },
        }),
      };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useCollabSession — ticket di autenticazione", () => {
  it("riusa il ticket già ottenuto per il primo handshake (niente secondo fetch)", async () => {
    const { unmount } = renderHook(() =>
      useCollabSession({ docName: "note:abcdefghijklmnopqrst" }),
    );

    await waitFor(() => expect(providerInstances.length).toBe(1));
    expect(fetchCount).toBe(1);

    // Primo handshake: il provider chiede il token → deve riusare il ticket
    // appena emesso (TTL 60s), senza un secondo round-trip HTTP.
    const token = await providerInstances[0].token();
    expect(token).toBe("tkt-1");
    expect(fetchCount).toBe(1);

    // Riconnessione successiva: il ticket monouso è consumato → fetch fresco.
    const reconnectToken = await providerInstances[0].token();
    expect(reconnectToken).toBe("tkt-2");
    expect(fetchCount).toBe(2);

    unmount();
  });
});
