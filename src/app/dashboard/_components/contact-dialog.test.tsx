// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ContactDialog } from "./contact-dialog";

const { addMock } = vi.hoisted(() => ({
  addMock: vi.fn<(formData: FormData) => Promise<void>>(async () => {}),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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

describe("ContactDialog", () => {
  it("il modal invia il nuovo contatto alla server action con il proprietario corrente", async () => {
    render(
      <ContactDialog ownerField="leadId" ownerId="l1" addAction={addMock} description="d" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Nuovo contatto" }));

    const nome = (await screen.findByLabelText("Nome")) as HTMLInputElement;
    fireEvent.change(nome, { target: { value: "Laura" } });
    fireEvent.change(screen.getByLabelText("Cognome"), { target: { value: "Bianchi" } });
    fireEvent.submit(nome.form as HTMLFormElement);

    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    const sent = addMock.mock.calls[0][0];
    expect(sent.get("leadId")).toBe("l1");
    expect(sent.get("firstName")).toBe("Laura");
    expect(sent.get("lastName")).toBe("Bianchi");
  });
});
