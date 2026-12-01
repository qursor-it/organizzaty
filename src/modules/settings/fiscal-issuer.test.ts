import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORGANIZATION_NUMBERING_SCOPE } from "@/modules/invoices/invoice.numbering";

vi.mock("@/modules/users/user.repository");
vi.mock("./settings.repository");

import * as userRepo from "@/modules/users/user.repository";
import { resolveFiscalIssuer } from "./fiscal-issuer.service";
import * as settingsRepo from "./settings.repository";

const settings = {
  brandName: "Qursor",
  brandEmail: "info@qursor.test",
  companyLegalName: "Acme Srl",
  companyVatNumber: "IT01234567890",
  companyTaxCode: null,
  companyTaxRegime: "forfettario",
  companyContributoPrevidenzialeRate: 4,
  companyAddressLine1: "Via Roma 1",
  companyDefaultMoneyAccountId: "acc-azienda",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(settingsRepo.read).mockResolvedValue(settings as never);
});

describe("resolveFiscalIssuer", () => {
  it("ambito dell'azienda: regime, contributo, conto e intestazione dalle impostazioni", async () => {
    const issuer = await resolveFiscalIssuer("u1", ORGANIZATION_NUMBERING_SCOPE);
    expect(issuer).toMatchObject({
      scope: ORGANIZATION_NUMBERING_SCOPE,
      taxRegime: "forfettario",
      contributoPrevidenzialeRate: 4,
      defaultMoneyAccountId: "acc-azienda",
      letterhead: { displayName: "Acme Srl", vatNumber: "IT01234567890", address: "Via Roma 1", email: "info@qursor.test" },
    });
    expect(userRepo.getProfile).not.toHaveBeenCalled();
  });

  it("l'azienda senza ragione sociale ripiega sul nome del brand", async () => {
    vi.mocked(settingsRepo.read).mockResolvedValue({ ...settings, companyLegalName: null } as never);
    expect((await resolveFiscalIssuer("u1", ORGANIZATION_NUMBERING_SCOPE)).letterhead.displayName).toBe("Qursor");
  });

  it("ambito di una persona: tutto dal profilo della membership", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue({
      taxRegime: "ordinario",
      contributoPrevidenzialeRate: 4,
      defaultMoneyAccountId: "acc-mario",
      displayName: "Mario Rossi",
      firstName: null,
      lastName: null,
      vatNumber: "IT999",
      taxCode: "RSSMRA",
      addressLine1: "Via Po 2",
      email: "mario@test.it",
    } as never);
    const issuer = await resolveFiscalIssuer("u1", "u1");
    expect(issuer).toMatchObject({
      scope: "u1",
      taxRegime: "ordinario",
      contributoPrevidenzialeRate: 4,
      defaultMoneyAccountId: "acc-mario",
      letterhead: { displayName: "Mario Rossi", vatNumber: "IT999", address: "Via Po 2", email: "mario@test.it" },
    });
  });

  it("persona senza profilo: ordinario, contributo 0, intestazione 'Emittente'", async () => {
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    expect(await resolveFiscalIssuer("u1", "u1")).toMatchObject({
      taxRegime: "ordinario",
      contributoPrevidenzialeRate: 0,
      defaultMoneyAccountId: null,
      letterhead: { displayName: "Emittente" },
    });
  });

  it("legge con il client passato, non con quello globale (dentro la transazione della fattura)", async () => {
    const tx = { marker: "tx" } as never;
    await resolveFiscalIssuer("u1", ORGANIZATION_NUMBERING_SCOPE, tx);
    expect(settingsRepo.read).toHaveBeenCalledWith(tx);
    vi.mocked(userRepo.getProfile).mockResolvedValue(null);
    await resolveFiscalIssuer("u1", "u1", tx);
    expect(userRepo.getProfile).toHaveBeenCalledWith("u1", tx);
  });
});
