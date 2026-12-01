import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { ConflictError, PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./invoice.repository");
vi.mock("@/modules/settings/settings.repository");
vi.mock("@/modules/audit/audit.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/audit/audit.service")>()),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/db", () => {
  const prisma = { $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)) };
  return { prisma, transaction: prisma.$transaction };
});

import { recordAudit } from "@/modules/audit/audit.service";
import * as settingsRepo from "@/modules/settings/settings.repository";
import * as invoiceRepo from "./invoice.repository";
import { changeInvoicingMode, updateCompanyNumbering } from "./invoicing-mode.service";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };

const settingsConAzienda = {
  organizationId: "org1",
  companyLegalName: "Acme Srl",
  companyVatNumber: "IT01234567890",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(settingsRepo.getOrCreate).mockResolvedValue(settingsConAzienda as never);
  vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("professionista");
  vi.mocked(settingsRepo.setInvoicingMode).mockResolvedValue({ ...settingsConAzienda, invoicingMode: "azienda" } as never);
  vi.mocked(invoiceRepo.countCreatedBetween).mockResolvedValue(0);
});

describe("changeInvoicingMode", () => {
  it("solo l'owner", async () => {
    await expect(changeInvoicingMode(admin, { mode: "azienda" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("senza fatture create nell'anno: cambia, con il lock esclusivo e l'audit", async () => {
    await changeInvoicingMode(owner, { mode: "azienda" });
    expect(settingsRepo.lockInvoicingMode).toHaveBeenCalledWith(expect.anything(), "exclusive");
    expect(settingsRepo.setInvoicingMode).toHaveBeenCalledWith("azienda", "o1", expect.anything());
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.invoicing_mode_changed",
        before: { invoicingMode: "professionista" },
        after: { invoicingMode: "azienda" },
      }),
      expect.anything(),
    );
  });

  it("con fatture create nell'anno: rifiutato, niente scritture", async () => {
    vi.mocked(invoiceRepo.countCreatedBetween).mockResolvedValue(3);
    await expect(changeInvoicingMode(owner, { mode: "azienda" })).rejects.toThrow(/3 fatture/);
    expect(settingsRepo.setInvoicingMode).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it("verso azienda servono ragione sociale e partita IVA", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue({ ...settingsConAzienda, companyVatNumber: null } as never);
    await expect(changeInvoicingMode(owner, { mode: "azienda" })).rejects.toBeInstanceOf(ConflictError);
    expect(settingsRepo.setInvoicingMode).not.toHaveBeenCalled();
  });

  it("già in quella modalità: niente da fare, niente audit", async () => {
    vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("azienda");
    await changeInvoicingMode(owner, { mode: "azienda" });
    expect(settingsRepo.setInvoicingMode).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it("verso professionista non chiede l'identità aziendale", async () => {
    vi.mocked(settingsRepo.getOrCreate).mockResolvedValue({ organizationId: "org1" } as never);
    vi.mocked(settingsRepo.lockInvoicingMode).mockResolvedValue("azienda");
    vi.mocked(settingsRepo.setInvoicingMode).mockResolvedValue({ organizationId: "org1", invoicingMode: "professionista" } as never);
    await changeInvoicingMode(owner, { mode: "professionista" });
    expect(settingsRepo.setInvoicingMode).toHaveBeenCalledWith("professionista", "o1", expect.anything());
  });
});

describe("updateCompanyNumbering", () => {
  beforeEach(() => {
    vi.mocked(settingsRepo.setCompanyNumbering).mockResolvedValue({ organizationId: "org1" } as never);
  });

  it("solo l'owner", async () => {
    await expect(updateCompanyNumbering(admin, { prefix: "FT", nextSequence: 5 })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("rifiutato se l'azienda ha già emesso quest'anno con la sua numerazione", async () => {
    vi.mocked(invoiceRepo.countCreatedBetween).mockResolvedValue(1);
    await expect(updateCompanyNumbering(owner, { prefix: "FT", nextSequence: 5 })).rejects.toBeInstanceOf(
      ConflictError,
    );
    // Conta solo l'ambito dell'azienda.
    expect(invoiceRepo.countCreatedBetween).toHaveBeenCalledWith(expect.any(Date), expect.any(Date), expect.anything(), "organization");
  });

  it("senza fatture dell'azienda quest'anno: imposta prefisso e primo numero e scrive l'audit", async () => {
    await updateCompanyNumbering(owner, { prefix: "FT", nextSequence: 46 });
    expect(settingsRepo.setCompanyNumbering).toHaveBeenCalledWith(
      { prefix: "FT", year: new Date().getFullYear(), nextSequence: 46 },
      "o1",
      expect.anything(),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.company_numbering_updated" }),
      expect.anything(),
    );
  });
});
