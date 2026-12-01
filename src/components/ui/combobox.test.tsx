// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Combobox } from "./combobox";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
});

async function openAndType(text: string) {
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.change(await screen.findByPlaceholderText("Cerca…"), { target: { value: text } });
}

describe("Combobox onCreate", () => {
  const options = [{ value: "a", label: "Mario Rossi" }];

  it("offre la creazione solo se il testo non coincide con un'opzione e la invoca col testo", async () => {
    const onCreate = vi.fn(async () => true);
    render(<Combobox options={options} value="" onValueChange={() => {}} onCreate={onCreate} />);

    await openAndType("mario rossi");
    expect(screen.queryByText(/^Crea/)).toBeNull();

    await openAndType("Luigi");
    await act(async () => {
      fireEvent.click(await screen.findByText(/^Crea/));
    });
    expect(onCreate).toHaveBeenCalledWith("Luigi");
  });
});
