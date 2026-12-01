// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { toast } from "sonner";
import { flushPendingSaves } from "@/lib/pending-saves";
import { useAutoSave } from "./use-auto-save";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

/** Salvataggio controllabile: si risolve solo quando lo decide il test. */
function deferred() {
  let resolve!: (value: { ok: boolean; error?: string }) => void;
  const promise = new Promise<{ ok: boolean; error?: string }>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("saveNow — i campi non testuali non aspettano", () => {
  it("salva immediatamente, senza attendere il debounce", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveNow());

    expect(save).toHaveBeenCalledOnce();
  });

  it("flussa il salvataggio di testo già in attesa invece di aggiungersene uno", async () => {
    // Caso reale: stavo scrivendo il titolo e cambio la priorità. Il
    // salvataggio invia lo stato completo, quindi ne basta uno solo.
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveSoon());
    act(() => result.current.saveNow());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(save).toHaveBeenCalledOnce();
  });
});

describe("saveSoon — il testo aspetta la pausa di digitazione", () => {
  it("non salva finché la digitazione continua", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    for (let i = 0; i < 5; i++) {
      act(() => result.current.saveSoon());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
    }
    expect(save).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(save).toHaveBeenCalledOnce();
  });
});

describe("un salvataggio alla volta", () => {
  it("una richiesta durante un'altra viene accodata, non lanciata in parallelo", async () => {
    // In parallelo si pesterebbero i piedi: nel dettaglio task il secondo
    // salvataggio fallirebbe col token di concorrenza ormai vecchio.
    const primo = deferred();
    const save = vi
      .fn()
      .mockImplementationOnce(() => primo.promise)
      .mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveNow());
    expect(save).toHaveBeenCalledTimes(1);

    act(() => result.current.saveNow());
    act(() => result.current.saveNow());
    expect(save).toHaveBeenCalledTimes(1); // ancora fermo: il primo è in volo

    await act(async () => {
      primo.resolve({ ok: true });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });

    // Le due richieste accodate collassano in una sola rispedizione.
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("l'ultimo stato vince: la rispedizione rilegge i valori correnti", async () => {
    const primo = deferred();
    const inviati: string[] = [];
    let valore = "a";
    const save = vi.fn().mockImplementation(() => {
      inviati.push(valore);
      return inviati.length === 1 ? primo.promise : Promise.resolve({ ok: true });
    });
    const { result } = renderHook(() => useAutoSave(() => save()));

    act(() => result.current.saveNow());
    valore = "b";
    act(() => result.current.saveNow());
    await act(async () => {
      primo.resolve({ ok: true });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(inviati).toEqual(["a", "b"]);
  });
});

describe("stato dell'indicatore", () => {
  it("saving → saved → idle da solo", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));
    expect(result.current.status).toBe("idle");

    await act(async () => {
      result.current.saveNow();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe("saved");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2600);
    });
    expect(result.current.status).toBe("idle");
  });

  it("un salvataggio fallito resta in errore col messaggio del server", async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: "Permesso negato" });
    const { result } = renderHook(() => useAutoSave(save));

    await act(async () => {
      result.current.saveNow();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Permesso negato");

    // E non si azzera da solo: l'errore resta finché non si riprova.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current.status).toBe("error");
  });

  it("un'eccezione (rete giù) è un errore, non un crash", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useAutoSave(save));

    await act(async () => {
      result.current.saveNow();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Errore di salvataggio");
  });

  it("reset annulla il salvataggio in attesa (cambio di entità nel modal)", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveSoon());
    act(() => result.current.reset());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });
});

describe("smontaggio", () => {
  it("un salvataggio in attesa non parte dopo lo smontaggio", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result, unmount } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveSoon());
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(save).not.toHaveBeenCalled();
  });
});

describe("errore da deploy", () => {
  it("se l'app e' stata aggiornata nel frattempo avvisa di ricaricare", async () => {
    const save = vi.fn().mockRejectedValue(new UnrecognizedActionError("not found"));
    const { result } = renderHook(() => useAutoSave(save));

    await act(async () => {
      result.current.saveNow();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe("error");
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "stale-deployment" }),
    );
  });
});

describe("flush — salvataggio forzato (es. prima di generare una versione)", () => {
  it("aspetta il salvataggio in volo, poi salva e ne restituisce l'esito", async () => {
    const first = deferred();
    const save = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveNow());
    let outcome: { ok: boolean } | undefined;
    act(() => {
      void result.current.flush().then((o) => {
        outcome = o;
      });
    });
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ ok: true });
    });
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({ ok: true });
  });

  it("assorbe il salvataggio di testo in attesa invece di aggiungersene un altro", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveSoon());
    await act(async () => {
      await result.current.flush();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(save).toHaveBeenCalledOnce();
  });

  it("un salvataggio chiesto durante il flush viene accodato, non lanciato in parallelo", async () => {
    const flushing = deferred();
    const save = vi
      .fn()
      .mockReturnValueOnce(flushing.promise)
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useAutoSave(save));

    act(() => {
      void result.current.flush();
    });
    act(() => result.current.saveNow());
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      flushing.resolve({ ok: true });
    });
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("chiusura dell'app: flushPendingSaves", () => {
  it("il salvataggio in attesa della pausa parte subito, e il flush ne aspetta la risposta", async () => {
    const answer = deferred();
    const save = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveSoon());
    let flushed = false;
    act(() => {
      void flushPendingSaves().then(() => {
        flushed = true;
      });
    });
    await act(async () => {});
    expect(save).toHaveBeenCalledOnce();
    expect(flushed).toBe(false);

    await act(async () => {
      answer.resolve({ ok: true });
    });
    expect(flushed).toBe(true);

    // Il timer della pausa è assorbito: nessun secondo salvataggio.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(save).toHaveBeenCalledOnce();
  });

  it("aspetta il salvataggio già in volo senza rispedirlo", async () => {
    const answer = deferred();
    const save = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useAutoSave(save));

    act(() => result.current.saveNow());
    let flushed = false;
    act(() => {
      void flushPendingSaves().then(() => {
        flushed = true;
      });
    });
    await act(async () => {});
    expect(flushed).toBe(false);

    await act(async () => {
      answer.resolve({ ok: true });
    });
    await act(async () => {});
    expect(flushed).toBe(true);
    expect(save).toHaveBeenCalledOnce();
  });

  it("senza modifiche in sospeso non salva niente", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    renderHook(() => useAutoSave(save));

    await act(async () => {
      await flushPendingSaves();
    });

    expect(save).not.toHaveBeenCalled();
  });
});
