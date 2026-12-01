// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { toast } from "sonner";
import { shouldReloadForStaleDeployment, toastIfStaleDeployment } from "./stale-deployment";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

function chunkLoadError() {
  return Object.assign(new Error("Loading chunk 812 failed."), { name: "ChunkLoadError" });
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("shouldReloadForStaleDeployment", () => {
  it("ricarica se la server action non esiste piu' sul server (deploy con la tab aperta)", () => {
    const error = new UnrecognizedActionError('Server Action "abc" was not found on the server.');
    expect(shouldReloadForStaleDeployment(error)).toBe(true);
  });

  it("ricarica se un chunk JS della build precedente non esiste piu'", () => {
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(true);
  });

  it("non ricarica per un errore qualsiasi", () => {
    expect(shouldReloadForStaleDeployment(new Error("Modificato da un altro utente"))).toBe(false);
    expect(shouldReloadForStaleDeployment("boom")).toBe(false);
  });

  it("non ricarica una seconda volta entro un minuto: l'errore allora non viene dal deploy", () => {
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(true);
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(false);
  });

  it("ricarica di nuovo passato il minuto", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(true);
    now.mockReturnValue(1_000_000 + 61_000);
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(true);
  });

  it("senza sessionStorage non ricarica: senza memoria del reload rischierebbe un ciclo", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(shouldReloadForStaleDeployment(chunkLoadError())).toBe(false);
  });
});

describe("toastIfStaleDeployment", () => {
  it("per un errore da deploy mostra un solo avviso, persistente, che permette di ricaricare", () => {
    const error = new UnrecognizedActionError('Server Action "abc" was not found on the server.');
    expect(toastIfStaleDeployment(error)).toBe(true);
    expect(toastIfStaleDeployment(error)).toBe(true);

    const options = vi.mocked(toast.error).mock.calls.map((call) => call[1]);
    // Stesso id: sonner aggiorna l'avviso invece di impilarne uno per tentativo.
    expect(options.map((o) => o?.id)).toEqual(["stale-deployment", "stale-deployment"]);
    expect(options[0]).toMatchObject({
      duration: Infinity,
      action: expect.objectContaining({ onClick: expect.any(Function) }),
    });
  });

  it("per un errore qualsiasi non mostra nulla", () => {
    vi.mocked(toast.error).mockClear();
    expect(toastIfStaleDeployment(new Error("Modificato da un altro utente"))).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
