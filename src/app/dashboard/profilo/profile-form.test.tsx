// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AccountForm, BillingForm } from "./profile-form";

vi.mock("./actions", () => ({ updateProfileAction: vi.fn(async () => ({})) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ setTheme: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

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

afterEach(cleanup);

describe("BillingForm", () => {
  it("professionista: mostra i dati fiscali della persona", () => {
    render(<BillingForm profile={null} invoicingMode="professionista" />);
    expect(screen.getByLabelText("Partita IVA")).toBeTruthy();
    expect(screen.getByLabelText("IBAN")).toBeTruthy();
    expect(screen.queryByTestId("profile-billing-note")).toBeNull();
  });

  it("azienda: niente dati fiscali, solo la nota che rimanda alle impostazioni", () => {
    render(
      <>
        <BillingForm profile={null} invoicingMode="azienda" />
        <AccountForm profile={null} />
      </>,
    );
    expect(screen.queryByLabelText("Partita IVA")).toBeNull();
    expect(screen.queryByLabelText("IBAN")).toBeNull();
    expect(screen.getByTestId("profile-billing-note")).toBeTruthy();
    // La persona resta modificabile.
    expect(screen.getByLabelText("Nome")).toBeTruthy();
  });
});
