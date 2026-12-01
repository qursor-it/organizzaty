// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AccountsCard } from "./accounts-card";

vi.mock("./actions", () => ({ updatePersonalAccountsAction: vi.fn(async () => ({})) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

const account = (name: string) => ({ id: name, name, balance: 10 });
const props = {
  pickable: [],
  personalMain: account("Mio"),
  personalTax: account("Mie tasse"),
  companyMain: account("Azienda"),
  companyTax: account("Tasse azienda"),
  hasMoneyAccess: true,
};

describe("AccountsCard", () => {
  it("con gli incassi aziendali mostra il blocco Aziendale e la matita", () => {
    render(<AccountsCard {...props} companyIncomeEnabled />);
    expect(screen.getByText("Aziendale")).toBeTruthy();
    expect(screen.getByLabelText("Cambia conti aziendali")).toBeTruthy();
  });

  it("in modalità azienda nasconde conti aziendali, saldi e matita", () => {
    render(<AccountsCard {...props} companyIncomeEnabled={false} />);
    expect(screen.queryByText("Aziendale")).toBeNull();
    expect(screen.queryByText("Azienda")).toBeNull();
    expect(screen.queryByLabelText("Cambia conti aziendali")).toBeNull();
    expect(screen.getByText("Personale")).toBeTruthy();
  });
});
