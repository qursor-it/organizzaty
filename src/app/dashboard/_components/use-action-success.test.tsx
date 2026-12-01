// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useActionSuccess } from "./use-action-success";

afterEach(() => cleanup());

/** Stato "successo" come lo restituiscono le action: oggetto nuovo, testo uguale. */
function esito(messaggio = "Salvato") {
  return { success: messaggio };
}

describe("useActionSuccess", () => {
  it("non scatta al primo render, quando l'azione non è ancora partita", () => {
    const onSuccess = vi.fn();
    renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { success?: string } },
    });

    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("scatta quando l'azione va a buon fine", () => {
    const onSuccess = vi.fn();
    const { rerender } = renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { success?: string } },
    });

    rerender({ state: esito() });

    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("scatta a OGNI salvataggio, anche col messaggio identico", () => {
    // È il bug che ha motivato questo hook: dipendendo da `state.success` la
    // stringa non cambia, l'effetto non riparte e dal secondo salvataggio in
    // poi il dialog resta aperto.
    const onSuccess = vi.fn();
    const { rerender } = renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { success?: string } },
    });

    rerender({ state: esito("Obiettivo aggiornato") });
    rerender({ state: esito("Obiettivo aggiornato") });
    rerender({ state: esito("Obiettivo aggiornato") });

    expect(onSuccess).toHaveBeenCalledTimes(3);
  });

  it("un re-render senza nuovo esito non lo rilancia", () => {
    const onSuccess = vi.fn();
    const stabile = esito();
    const { rerender } = renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { success?: string } },
    });

    rerender({ state: stabile });
    rerender({ state: stabile });

    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("montando su uno stato già di successo non scatta: non è un salvataggio nuovo", () => {
    // Succede quando il componente si rimonta portandosi dietro lo stato — e
    // in sviluppo a ogni montaggio, che React fa due volte. Senza il confronto
    // sull'identità il dialog si chiuderebbe da solo appena riaperto.
    const onSuccess = vi.fn();
    renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: esito() },
    });

    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("su errore non scatta", () => {
    const onSuccess = vi.fn();
    const { rerender } = renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { success?: string; error?: string } },
    });

    rerender({ state: { error: "Importo non valido" } });

    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("riconosce anche la forma { ok: true } usata da alcune action", () => {
    const onSuccess = vi.fn();
    const { rerender } = renderHook(({ state }) => useActionSuccess(state, onSuccess), {
      initialProps: { state: {} as { ok?: boolean } },
    });

    rerender({ state: { ok: true } });
    expect(onSuccess).toHaveBeenCalledTimes(1);

    rerender({ state: { ok: false } });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("usa sempre l'ultima callback, non quella del primo render", () => {
    // Le chiamate passano una freccia nuova a ogni render: senza il ref
    // sull'ultima si chiuderebbe il dialog sbagliato dopo un cambio di stato.
    const prima = vi.fn();
    const dopo = vi.fn();
    const { rerender } = renderHook(
      ({ state, cb }) => useActionSuccess(state, cb),
      { initialProps: { state: {} as { success?: string }, cb: prima } },
    );

    rerender({ state: esito(), cb: dopo });

    expect(prima).not.toHaveBeenCalled();
    expect(dopo).toHaveBeenCalledTimes(1);
  });
});
