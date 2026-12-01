// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Button } from "@/components/ui/button";

import { READ_ONLY_REASON, ReadOnlyProvider, useReadOnly } from "./read-only-context";
import { ReadOnlyFieldset, ReadOnlyNotice } from "./read-only-fieldset";

afterEach(cleanup);

function Probe() {
  const { readOnly, reason } = useReadOnly();
  return <p data-testid="probe">{readOnly ? `ro:${reason}` : "rw"}</p>;
}

describe("ReadOnlyProvider", () => {
  it("senza provider si scrive liberamente", () => {
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("rw");
  });

  it("in sola lettura espone la ragione", () => {
    render(
      <ReadOnlyProvider readOnly>
        <Probe />
      </ReadOnlyProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe(`ro:${READ_ONLY_REASON}`);
  });

  it("l'avviso compare solo in sola lettura", () => {
    const { rerender } = render(
      <ReadOnlyProvider readOnly={false}>
        <ReadOnlyNotice />
      </ReadOnlyProvider>,
    );
    expect(screen.queryByRole("note")).toBeNull();
    rerender(
      <ReadOnlyProvider readOnly>
        <ReadOnlyNotice />
      </ReadOnlyProvider>,
    );
    expect(screen.getByRole("note").textContent).toBe(READ_ONLY_REASON);
  });

  it("il fieldset disattiva i controlli solo in sola lettura", () => {
    const { rerender } = render(
      <ReadOnlyProvider readOnly={false}>
        <ReadOnlyFieldset>
          <input aria-label="campo" />
        </ReadOnlyFieldset>
      </ReadOnlyProvider>,
    );
    expect((screen.getByLabelText("campo") as HTMLInputElement).matches(":disabled")).toBe(false);
    rerender(
      <ReadOnlyProvider readOnly>
        <ReadOnlyFieldset>
          <input aria-label="campo" />
        </ReadOnlyFieldset>
      </ReadOnlyProvider>,
    );
    expect((screen.getByLabelText("campo") as HTMLInputElement).matches(":disabled")).toBe(true);
  });
});

describe("Button in sola lettura", () => {
  const wrap = (ui: React.ReactNode, readOnly = true) => render(<ReadOnlyProvider readOnly={readOnly}>{ui}</ReadOnlyProvider>);

  it("il submit si disattiva e mostra la ragione", () => {
    wrap(<Button type="submit">Salva</Button>);
    const b = screen.getByRole("button", { name: "Salva" }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.title).toBe(READ_ONLY_REASON);
  });

  it("il submit marcato readOnlySafe resta attivo", () => {
    wrap(
      <Button type="submit" readOnlySafe>
        Cerca
      </Button>,
    );
    expect((screen.getByRole("button", { name: "Cerca" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("il pulsante `writes` si spegne, quello normale no", () => {
    const onClick = vi.fn();
    wrap(
      <>
        <Button type="button" writes onClick={onClick}>
          Nuovo
        </Button>
        <Button type="button" onClick={onClick}>
          Apri
        </Button>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Nuovo" }));
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apri" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("fuori dalla sola lettura non cambia niente", () => {
    wrap(
      <Button type="submit" writes>
        Salva
      </Button>,
      false,
    );
    const b = screen.getByRole("button", { name: "Salva" }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    expect(b.title).toBe("");
  });

  it("il submit non parte il form", () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    wrap(
      <form onSubmit={onSubmit}>
        <Button type="submit">Salva</Button>
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
