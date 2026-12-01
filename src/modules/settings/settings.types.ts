import type { z } from "zod";
import type { InvoicingMode, TaxRegime, Theme } from "@/generated/prisma/client";
import type { updateCompanyIdentitySchema, updateSettingsSchema } from "./settings.schema";

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
export type UpdateCompanyIdentityInput = z.infer<typeof updateCompanyIdentitySchema>;

/** Impostazioni con i Decimal mappati a number. */
export interface AppSettingsData {
  organizationId: string;
  brandName: string;
  /** Indirizzo con cui mostrare il logo della board (route pubblica, o URL scritto a mano). */
  brandLogoUrl: string | null;
  /** Chiave sullo storage del logo caricato (null = nessun file nostro). */
  brandLogoStorageKey: string | null;
  /** MIME del logo caricato, per servirlo e per incorporarlo in stampa. */
  brandLogoMimeType: string | null;
  brandWebsite: string | null;
  brandEmail: string | null;
  brandPhone: string | null;
  timezone: string;
  defaultCurrency: string;
  locale: string;
  dateFormat: string;
  quoteNumberPrefix: string;
  quoteNumberIncludeYear: boolean;
  quoteNumberNextSequence: number;
  quoteDefaultTaxRate: number;
  quoteDefaultValidityDays: number;
  quoteFontFamily: string;
  marcaDaBolloAmount: number;
  marcaDaBolloThreshold: number;
  invoiceDefaultPrefix: string;
  invoiceDefaultPaymentDueDays: number;
  invoiceDefaultNotes: string | null;
  invoicingMode: InvoicingMode;
  invoiceCurrentYear: number | null;
  invoiceNextSequence: number;
  companyLegalName: string | null;
  companyVatNumber: string | null;
  companyTaxCode: string | null;
  companyTaxRegime: TaxRegime;
  companyContributoPrevidenzialeRate: number;
  companySdi: string | null;
  companyPec: string | null;
  companyAddressLine1: string | null;
  companyAddressLine2: string | null;
  companyCity: string | null;
  companyPostalCode: string | null;
  companyProvince: string | null;
  companyCountry: string | null;
  companyIban: string | null;
  companyBankName: string | null;
  companyDefaultMoneyAccountId: string | null;
  appDisplayName: string;
  taskAutoArchiveDays: number;
  /** Giorni di stallo (nessun cambio di colonna/stato) prima del primo promemoria "task fermo"; 0 = disattivato. */
  taskStaleReminderDays: number;
  revenueGoalEnabled: boolean;
  revenueGoalAmount: number | null;
  revenueGoalDeadline: Date | null;
  /** Connettore MCP: null = mai deciso dai settings (vale il fallback FEATURE_MCP). */
  mcpEnabled: boolean | null;
  disabledModules: string[];
  discordWebhookUrl: string | null;
  discordEnabled: boolean;
  discordNotifyTaskAssigned: boolean;
  discordNotifyCalendarEvent: boolean;
  discordNotifyCallProposalCreated: boolean;
  discordNotifyCallProposalConfirmed: boolean;
  discordNotifyCallProposalDeclined: boolean;
  discordNotifyCallProposalSelected: boolean;
  discordNotifyTaskStale: boolean;
  discordNotifyLeadReceived: boolean;
  defaultTheme: Theme;
  updatedAt: Date;
  updatedById: string | null;
}
