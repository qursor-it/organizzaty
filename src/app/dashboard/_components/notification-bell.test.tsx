// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NotificationBell } from "./notification-bell";

// Sotto piena suite con la macchina carica (worker in starvation) il budget
// async di default (1s) è occasionalmente sforato da questi test SSE/polling:
// più margine qui non maschera regressioni, solo le fa fallire più lentamente.
configure({ asyncUtilTimeout: 5000 });

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const toastErrorMock = vi.fn();
const toastMock = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign((...args: unknown[]) => toastMock(...args), {
    error: (...args: unknown[]) => toastErrorMock(...args),
  }),
}));

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response;
}

function listResponse(items: unknown[]) {
  return jsonResponse({ data: items, pagination: { page: 1, pageSize: 20, total: items.length } });
}

const NOTIF_A = {
  id: "n1",
  actorId: "u1",
  actorName: "Luigi",
  title: "Luigi ti ha assegnato il task «HUB-1 — Fare cose»",
  snippet: null,
  url: "/dashboard/task/HUB-1",
  readAt: null,
  createdAt: new Date().toISOString(),
};

const NOTIF_B = {
  id: "n2",
  actorId: "u2",
  actorName: "Anna",
  title: "Anna ha commentato «HUB-2 — Altro task»",
  snippet: "Ciao a tutti, guardate qui",
  url: "/dashboard/task/HUB-2#comment-c1",
  readAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
};

let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  fetchMock = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal("fetch", fetchMock);
}

/** EventSource finta e controllabile, per pilotare message/error dai test. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static reset() {
    FakeEventSource.instances = [];
  }
  url: string;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  emitMessage(data: string) {
    this.onmessage?.({ data });
  }
  emitError() {
    this.onerror?.();
  }
  close() {
    this.closed = true;
  }
}

function stubEventSource() {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  pushMock.mockClear();
  toastErrorMock.mockClear();
  toastMock.mockClear();
});

describe("NotificationBell — badge", () => {
  it("nessun badge quando non ci sono notifiche non lette", () => {
    stubFetch(() => listResponse([]));
    render(<NotificationBell initialUnread={0} />);
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByRole("button", { name: "Notifiche" })).toBeTruthy();
  });

  it("mostra il conteggio non letto nel badge e nell'aria-label", () => {
    stubFetch(() => listResponse([]));
    render(<NotificationBell initialUnread={3} />);
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Notifiche (3 non lette)" })).toBeTruthy();
  });

  it("applica il cap 9+ oltre le 9 non lette", () => {
    stubFetch(() => listResponse([]));
    render(<NotificationBell initialUnread={12} />);
    expect(screen.getByText("9+")).toBeTruthy();
  });
});

describe("NotificationBell — apertura popover", () => {
  it("apre il popover, fetcha la pagina 1 e mostra i titoli", async () => {
    stubFetch((url) => {
      expect(String(url)).toBe("/api/v1/notifications?page=1");
      return listResponse([NOTIF_A, NOTIF_B]);
    });
    render(<NotificationBell initialUnread={1} />);

    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));

    await waitFor(() => {
      expect(screen.getByText(NOTIF_A.title)).toBeTruthy();
    });
    expect(screen.getByText(NOTIF_B.title)).toBeTruthy();
    expect(screen.getByText("Luigi")).toBeTruthy();
    expect(screen.getByText(NOTIF_B.snippet)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/notifications?page=1");
  });

  it("stato vuoto: 'Nessuna notifica'", async () => {
    stubFetch(() => listResponse([]));
    render(<NotificationBell initialUnread={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Notifiche" }));
    await waitFor(() => {
      expect(screen.getByText("Nessuna notifica")).toBeTruthy();
    });
  });

  it("errore di fetch: messaggio con riprova", async () => {
    stubFetch(() => jsonResponse({ error: { code: "INTERNAL_ERROR" } }, false));
    render(<NotificationBell initialUnread={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Notifiche" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Riprova" })).toBeTruthy();
    });
  });
});

describe("NotificationBell — click riga", () => {
  it("riga non letta: segna letta in ottimistico, POST read, naviga e decrementa il badge", async () => {
    stubFetch((url, init) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([NOTIF_A]);
      if (String(url) === "/api/v1/notifications/n1/read" && init?.method === "POST") {
        return jsonResponse({ data: { ok: true } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    render(<NotificationBell initialUnread={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));
    await waitFor(() => screen.getByText(NOTIF_A.title));

    fireEvent.click(screen.getByText(NOTIF_A.title));

    expect(pushMock).toHaveBeenCalledWith("/dashboard/task/HUB-1");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/notifications/n1/read",
        expect.objectContaining({ method: "POST" }),
      );
    });
    // Badge sparisce (0 non lette) dopo il click ottimistico.
    expect(screen.queryByRole("button", { name: /Notifiche \(/ })).toBeNull();
  });

  it("pulsante «Segna come letta»: POST read e badge decrementato, senza navigare", async () => {
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([NOTIF_A]);
      return jsonResponse({ data: { ok: true } });
    });
    render(<NotificationBell initialUnread={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Segna come letta" }));

    expect(pushMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/notifications/n1/read", expect.objectContaining({ method: "POST" }));
    expect(screen.queryByRole("button", { name: /Notifiche \(/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Segna come letta" })).toBeNull();
  });

  it("riga già letta: solo navigazione, nessuna POST read", async () => {
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([NOTIF_B]);
      throw new Error(`unexpected fetch: ${url}`);
    });
    render(<NotificationBell initialUnread={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Notifiche" }));
    await waitFor(() => screen.getByText(NOTIF_B.title));

    fireEvent.click(screen.getByText(NOTIF_B.title));

    expect(pushMock).toHaveBeenCalledWith(NOTIF_B.url);
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/read"),
      expect.anything(),
    );
  });
});

describe("NotificationBell — segna tutte come lette", () => {
  it("azzera il badge e i pallini non letti (ottimistico)", async () => {
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([NOTIF_A]);
      if (String(url) === "/api/v1/notifications/read-all") return jsonResponse({ data: { ok: true } });
      throw new Error(`unexpected fetch: ${url}`);
    });
    render(<NotificationBell initialUnread={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));
    await waitFor(() => screen.getByText(NOTIF_A.title));

    fireEvent.click(screen.getByRole("button", { name: "Segna tutte come lette" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/notifications/read-all",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(screen.queryByRole("button", { name: /Notifiche \(/ })).toBeNull();
  });

  it("in caso di errore ripristina badge e pallini e mostra un toast", async () => {
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([NOTIF_A]);
      if (String(url) === "/api/v1/notifications/read-all") return jsonResponse({}, false);
      throw new Error(`unexpected fetch: ${url}`);
    });
    render(<NotificationBell initialUnread={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));
    await waitFor(() => screen.getByText(NOTIF_A.title));

    fireEvent.click(screen.getByRole("button", { name: "Segna tutte come lette" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "Notifiche (1 non letta)" })).toBeTruthy();
  });
});

describe("NotificationBell — refetch count su focus", () => {
  it("refetcha il conteggio al focus della finestra, throttled a 30s", async () => {
    vi.useFakeTimers();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: countCalls === 1 ? 5 : 7 } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.runOnlyPendingTimersAsync();
    });
    expect(countCalls).toBe(1);
    expect(screen.getByText("5")).toBeTruthy();

    // Entro 30s: throttled, nessuna nuova fetch.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.runOnlyPendingTimersAsync();
    });
    expect(countCalls).toBe(1);

    // Dopo 30s: refetch consentito.
    await act(async () => {
      vi.advanceTimersByTime(31_000);
      window.dispatchEvent(new Event("focus"));
      await vi.runOnlyPendingTimersAsync();
    });
    expect(countCalls).toBe(2);
    expect(screen.getByText("7")).toBeTruthy();

    vi.useRealTimers();
  });
});

describe("NotificationBell — badge live via SSE", () => {
  it("un bump successivo al baseline provoca un refetch", async () => {
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: 9 } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);

    const source = FakeEventSource.instances[0];
    expect(source).toBeTruthy();

    act(() => {
      source.emitMessage("3"); // baseline, necessaria prima del bump
    });

    act(() => {
      source.emitMessage("4"); // bump: revisione superiore
    });
    await waitFor(() => expect(countCalls).toBe(1));
    // `countCalls` sale quando la fetch *parte*: il badge si aggiorna solo dopo
    // la risposta e il re-render, quindi qui serve un'attesa (findByText), non
    // una lettura sincrona — altrimenti il test è flaky sotto carico.
    expect(await screen.findByText("9")).toBeTruthy();
  });

  it("con la scheda visibile, una notifica nuova arrivata col bump appare come toast", async () => {
    stubEventSource();
    const fresh = { ...NOTIF_A, id: "n9", createdAt: new Date(Date.now() + 60_000).toISOString() };
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") return listResponse([fresh, NOTIF_A]);
      return jsonResponse({ data: { count: 1 } });
    });
    render(<NotificationBell initialUnread={0} />);
    const source = FakeEventSource.instances[0];
    act(() => source.emitMessage("3"));
    act(() => source.emitMessage("4"));

    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(toastMock).toHaveBeenCalledWith(fresh.title, expect.objectContaining({ id: "n9", closeButton: true }));
  });

  it("un bump con revisione non superiore non provoca refetch", async () => {
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: 9 } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitMessage("5"); // baseline
    });
    act(() => {
      source.emitMessage("5"); // stessa revisione: heartbeat, non un bump
    });
    expect(countCalls).toBe(0);
  });

  it("una regressione (reset del sidecar riavviato) è trattata come nuova baseline: refetch subito, e i bump successivi restano attivi", async () => {
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: countCalls } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitMessage("0"); // baseline
    });
    expect(countCalls).toBe(0);

    act(() => {
      source.emitMessage("5"); // bump normale: rev 5 > lastRev 0
    });
    await waitFor(() => expect(countCalls).toBe(1));

    act(() => {
      // Il sidecar è ripartito: il contatore in-memory riparte da 0, quindi
      // il relay inoltra rev 1 anche se è minore dell'ultima vista (5).
      source.emitMessage("1");
    });
    await waitFor(() => expect(countCalls).toBe(2));

    act(() => {
      source.emitMessage("2"); // bump sopra la nuova baseline (1): ancora attivo
    });
    await waitFor(() => expect(countCalls).toBe(3));
  });

  it("bump con popover aperto rifetcha anche la lista", async () => {
    stubEventSource();
    let listCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications?page=1") {
        listCalls += 1;
        return listResponse([NOTIF_A]);
      }
      if (String(url) === "/api/v1/notifications/unread-count") {
        return jsonResponse({ data: { count: 1 } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    render(<NotificationBell initialUnread={1} />);
    fireEvent.click(screen.getByRole("button", { name: /Notifiche/ }));
    await waitFor(() => screen.getByText(NOTIF_A.title));
    expect(listCalls).toBe(1);

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emitMessage("1"); // baseline
    });
    act(() => {
      source.emitMessage("2"); // bump: popover aperto → anche la lista
    });
    await waitFor(() => expect(listCalls).toBe(2));
  });

  it("errore della source: parte il polling di fallback ogni 60s, il refetch su focus continua a funzionare", async () => {
    vi.useFakeTimers();
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: 2 } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitError();
    });
    expect(source.closed).toBe(true);
    expect(countCalls).toBe(0);

    // Avanti di 60s: il polling di fallback fa una fetch del conteggio.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(countCalls).toBe(1);

    // Il refetch su focus resta indipendente e continua a funzionare (senza
    // avanzare l'orologio fittizio: sveglierebbe anche il prossimo tick del
    // polling di fallback ancora armato, che qui non è quello sotto test).
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(countCalls).toBe(2);

    vi.useRealTimers();
  });

  it("riconnessione riuscita spegne il polling di fallback", async () => {
    vi.useFakeTimers();
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") {
        countCalls += 1;
        return jsonResponse({ data: { count: 2 } });
      }
      return listResponse([]);
    });
    render(<NotificationBell initialUnread={1} />);
    const first = FakeEventSource.instances[0];

    act(() => {
      first.emitError();
    });

    // Backoff base (1s, pattern board-sync): riconnessione con nuova source.
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(FakeEventSource.instances.length).toBe(2);
    const second = FakeEventSource.instances[1];

    act(() => {
      second.emitMessage("0"); // baseline della riconnessione: polling spento
    });

    const callsAtReconnect = countCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    // Nessuna fetch aggiuntiva oltre quelle già attese: il polling è spento.
    expect(countCalls).toBe(callsAtReconnect);

    vi.useRealTimers();
  });
});

describe("NotificationBell — tab in background", () => {
  let visibility: DocumentVisibilityState = "visible";

  function setVisibility(next: DocumentVisibilityState) {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  }

  beforeEach(() => {
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

  it("chiude lo stream dopo 10s di tab nascosta e lo riapre quando torna visibile", async () => {
    vi.useFakeTimers();
    stubEventSource();
    stubFetch(() => jsonResponse({ data: { count: 0 } }));
    render(<NotificationBell initialUnread={0} />);
    const first = FakeEventSource.instances[0];

    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(first.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(1);

    act(() => setVisibility("visible"));
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].closed).toBe(false);
  });

  it("alla riapertura recupera i bump arrivati mentre la tab era nascosta", async () => {
    vi.useFakeTimers();
    stubEventSource();
    let countCalls = 0;
    stubFetch((url) => {
      if (String(url) === "/api/v1/notifications/unread-count") countCalls += 1;
      return jsonResponse({ data: { count: 0 } });
    });
    render(<NotificationBell initialUnread={0} />);
    act(() => FakeEventSource.instances[0].emitMessage("3"));

    act(() => setVisibility("hidden"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    act(() => setVisibility("visible"));
    await act(async () => {});
    const before = countCalls;

    // Baseline della nuova connessione: la revisione e' avanzata mentre era chiusa.
    act(() => FakeEventSource.instances[1].emitMessage("5"));
    await act(async () => {});
    expect(countCalls).toBe(before + 1);
  });
});
