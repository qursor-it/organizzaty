import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn().mockResolvedValue({ id: "u1" }) }));
vi.mock("@/modules/personal-finance/personal-finance.service", () => ({
  updatePersonalAccounts: vi.fn(),
  updatePersonalTaxRates: vi.fn(),
}));

import {
  updatePersonalAccounts,
  updatePersonalTaxRates,
} from "@/modules/personal-finance/personal-finance.service";
import { updatePersonalAccountsAction, updateTaxRatesAction } from "./actions";

afterEach(() => vi.clearAllMocks());

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

describe("updatePersonalAccountsAction", () => {
  it("invia i conti aziendali resi dal form, traducendo il sentinel in vuoto (azzera)", async () => {
    await updatePersonalAccountsAction({}, form({ companyMainAccountId: "a1", companyTaxAccountId: "__none__" }));
    expect(updatePersonalAccounts).toHaveBeenCalledWith(
      { id: "u1" },
      { companyMainAccountId: "a1", companyTaxAccountId: "" },
    );
  });

  it("modalità azienda: i conti aziendali non sono nel form, quindi non si inviano e non si cancellano", async () => {
    await updatePersonalAccountsAction({}, form({}));
    const data = vi.mocked(updatePersonalAccounts).mock.calls.at(-1)?.[1] as Record<string, string>;
    expect(data).not.toHaveProperty("companyMainAccountId");
    expect(data).not.toHaveProperty("companyTaxAccountId");
  });
});

describe("updateTaxRatesAction", () => {
  it("invia entrambe le percentuali quando il form le rende", async () => {
    await updateTaxRatesAction({}, form({ personalTaxRate: "30", companyTaxRate: "20" }));
    expect(updatePersonalTaxRates).toHaveBeenCalledWith(
      { id: "u1" },
      { personalTaxRate: "30", companyTaxRate: "20" },
    );
  });

  it("modalità azienda: la percentuale aziendale non è nel form, quindi non si invia", async () => {
    await updateTaxRatesAction({}, form({ personalTaxRate: "30" }));
    const data = vi.mocked(updatePersonalTaxRates).mock.calls.at(-1)?.[1] as Record<string, string>;
    expect(data).toEqual({ personalTaxRate: "30" });
  });
});
