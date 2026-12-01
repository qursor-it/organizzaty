import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

vi.mock("@/lib/db", () => ({
  prisma: { organizationSettings: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), upsert: vi.fn() } },
}));

// Senza richiesta Next né ripiego, currentOrganizationId lancia: qui serve un'azienda.
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  currentOrganizationId: vi.fn(async () => "default-organization"),
}));

import { prisma } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { getOrCreate } from "./settings.repository";

/** Riga `OrganizationSettings` completa, come la restituisce Prisma (Decimal veri, tutte le colonne). */
function row(overrides: Partial<Prisma.OrganizationSettingsGetPayload<true>> = {}) {
  return {
    organizationId: DEFAULT_ORGANIZATION_ID,
    brandName: "qursor",
    brandLogoUrl: null,
    brandLogoStorageKey: null,
    brandLogoMimeType: null,
    brandWebsite: null,
    brandEmail: null,
    brandPhone: null,
    timezone: "Europe/Rome",
    defaultCurrency: "EUR",
    locale: "it-IT",
    dateFormat: "DD/MM/YYYY",
    quoteNumberPrefix: "PRV",
    quoteNumberIncludeYear: true,
    quoteNumberNextSequence: 1,
    taskCodeNextSequence: 1,
    quoteDefaultTaxRate: new Prisma.Decimal(22),
    quoteDefaultValidityDays: 30,
    quoteFontFamily: "geist",
    marcaDaBolloAmount: new Prisma.Decimal("2.00"),
    marcaDaBolloThreshold: new Prisma.Decimal("77.47"),
    invoiceDefaultPrefix: "FT",
    invoiceDefaultPaymentDueDays: 30,
    invoiceDefaultNotes: null,
    invoicingMode: "professionista",
    invoiceCurrentYear: null,
    invoiceNextSequence: 1,
    companyLegalName: null,
    companyVatNumber: null,
    companyTaxCode: null,
    companyTaxRegime: "ordinario",
    companyContributoPrevidenzialeRate: new Prisma.Decimal(0),
    companySdi: null,
    companyPec: null,
    companyAddressLine1: null,
    companyAddressLine2: null,
    companyCity: null,
    companyPostalCode: null,
    companyProvince: null,
    companyCountry: null,
    companyIban: null,
    companyBankName: null,
    companyDefaultMoneyAccountId: null,
    mcpEnabled: null,
    disabledModules: [],
    discordWebhookUrl: null,
    discordEnabled: false,
    discordNotifyTaskAssigned: false,
    discordNotifyCalendarEvent: false,
    discordNotifyCallProposalCreated: false,
    discordNotifyCallProposalConfirmed: false,
    discordNotifyCallProposalDeclined: false,
    discordNotifyCallProposalSelected: false,
    discordNotifyTaskStale: false,
    discordNotifyLeadReceived: false,
    appDisplayName: "HUB",
    defaultTheme: "light",
    taskAutoArchiveDays: 30,
    taskStaleReminderDays: 0,
    revenueGoalEnabled: false,
    revenueGoalAmount: null,
    revenueGoalDeadline: null,
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    updatedById: null,
    ...overrides,
  } satisfies Prisma.OrganizationSettingsGetPayload<true>;
}

beforeEach(() => vi.clearAllMocks());

describe("getOrCreate", () => {
  // getSettings() gira a ogni render del layout, e il prefetch dei link della
  // sidebar ne fa partire decine per caricamento: se il percorso normale fosse
  // un upsert, ognuno costerebbe una transazione (BEGIN, SELECT, SELECT, COMMIT)
  // per non scrivere nulla.
  it("se la riga esiste la legge e basta, senza scritture né transazioni", async () => {
    vi.mocked(prisma.organizationSettings.findUnique).mockResolvedValue(row({ quoteNumberPrefix: "OFF" }));
    // Anche il ramo sbagliato ha una risposta valida: se qualcuno rimette
    // l'upsert, il test cade sulle asserzioni qui sotto e non su un crash.
    vi.mocked(prisma.organizationSettings.upsert).mockResolvedValue(row());

    const settings = await getOrCreate();

    expect(prisma.organizationSettings.findUnique).toHaveBeenCalledExactlyOnceWith({
      where: { organizationId: DEFAULT_ORGANIZATION_ID },
    });
    expect(prisma.organizationSettings.upsert).not.toHaveBeenCalled();
    expect(settings.quoteNumberPrefix).toBe("OFF");
    // I Decimal escono come number: è il contratto di AppSettingsData.
    expect(settings.quoteDefaultTaxRate).toBe(22);
    expect(settings.marcaDaBolloThreshold).toBe(77.47);
  });

  it("se la riga manca la crea con i default (prima installazione)", async () => {
    vi.mocked(prisma.organizationSettings.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.organizationSettings.upsert).mockResolvedValue(row());

    const settings = await getOrCreate();

    expect(prisma.organizationSettings.upsert).toHaveBeenCalledExactlyOnceWith({
      where: { organizationId: DEFAULT_ORGANIZATION_ID },
      update: {},
      create: { organizationId: DEFAULT_ORGANIZATION_ID },
    });
    expect(settings.organizationId).toBe(DEFAULT_ORGANIZATION_ID);
    expect(settings.quoteDefaultTaxRate).toBe(22);
  });

  it("se un'altra richiesta l'ha appena creata (P2002) la rilegge invece di fallire", async () => {
    vi.mocked(prisma.organizationSettings.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.organizationSettings.upsert).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "7" }),
    );
    vi.mocked(prisma.organizationSettings.findUniqueOrThrow).mockResolvedValue(row({ quoteNumberPrefix: "OFF" }));

    const settings = await getOrCreate();

    expect(settings.quoteNumberPrefix).toBe("OFF");
  });

  it("ogni altro errore dell'upsert risale", async () => {
    vi.mocked(prisma.organizationSettings.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.organizationSettings.upsert).mockRejectedValue(new Error("database giù"));

    await expect(getOrCreate()).rejects.toThrow("database giù");
    expect(prisma.organizationSettings.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});
