// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/dashboard/clienti",
  useSearchParams: () => new URLSearchParams(),
}));

import { FilterBar, FilterSearchInput } from "./filter-bar";

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderSearch() {
  render(
    <FilterBar>
      <FilterSearchInput paramKey="search" value="" aria-label="Cerca" />
    </FilterBar>,
  );
  return screen.getByLabelText("Cerca");
}

/** Scrive un tasto alla volta, con `gapMs` tra l'uno e l'altro, come una persona. */
function type(input: HTMLElement, text: string, gapMs: number) {
  let typed = "";
  for (const ch of text) {
    typed += ch;
    fireEvent.change(input, { target: { value: typed } });
    act(() => vi.advanceTimersByTime(gapMs));
  }
}

describe("FilterSearchInput — quando parte la ricerca", () => {
  // Misurato sulla lista clienti: il server risponde in ~20 ms, quindi
  // l'attesa che l'utente sente è quasi tutta debounce. Oltre ~300 ms la
  // pagina sembra ferma dopo aver scritto.
  it("la ricerca si applica entro 300 ms da quando si smette di scrivere", () => {
    const input = renderSearch();
    type(input, "ros", 100);
    expect(replace).not.toHaveBeenCalled(); // 100 ms dall'ultimo tasto: presto

    act(() => vi.advanceTimersByTime(200)); // 300 ms dall'ultimo tasto

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/dashboard/clienti?search=ros");
  });

  // Il debounce esiste per non fare una richiesta al server per ogni tasto.
  it("scrivendo più lettere di seguito parte una sola ricerca, non una per tasto", () => {
    const input = renderSearch();
    type(input, "rossi", 100);

    act(() => vi.advanceTimersByTime(5000));

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/dashboard/clienti?search=rossi");
  });
});
