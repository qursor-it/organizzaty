import type { z } from "zod";
import type { PersonalInvoiceStatus } from "@/generated/prisma/client";
import type {
  createPersonalClientSchema,
  createPersonalInvoiceSchema,
  createPersonalTaxPaymentSchema,
  personalFinanceQuerySchema,
  setPersonalInvoiceStatusSchema,
  updatePersonalClientSchema,
  updatePersonalInvoiceSchema,
  updateTaxRatesSchema,
} from "./personal-finance.schema";

export type CreatePersonalClientInput = z.infer<typeof createPersonalClientSchema>;
export type UpdatePersonalClientInput = z.infer<typeof updatePersonalClientSchema>;
export type CreatePersonalInvoiceInput = z.infer<typeof createPersonalInvoiceSchema>;
export type UpdatePersonalInvoiceInput = z.infer<typeof updatePersonalInvoiceSchema>;
export type SetPersonalInvoiceStatusInput = z.infer<typeof setPersonalInvoiceStatusSchema>;
export type CreatePersonalTaxPaymentInput = z.infer<typeof createPersonalTaxPaymentSchema>;
export type UpdateTaxRatesInput = z.infer<typeof updateTaxRatesSchema>;
export type PersonalFinanceQuery = z.infer<typeof personalFinanceQuerySchema>;

export interface PersonalClientData {
  id: string;
  userId: string;
  name: string;
  vatOrTaxCode: string | null;
  email: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface PersonalInvoiceData {
  id: string;
  userId: string;
  personalClientId: string;
  number: string;
  issueDate: Date;
  description: string;
  amount: number;
  currency: string;
  status: PersonalInvoiceStatus;
  paidAt: Date | null;
  /** Conto PERSONALE di accredito: null solo sulle fatture create prima di questo campo. */
  toAccountId: string | null;
  /** % di tasse accantonata su questa fattura (diversa da quella generale del profilo). */
  taxPercent: number | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/** Fattura personale arricchita col nome cliente, per la tabella. */
export interface PersonalInvoiceRow extends PersonalInvoiceData {
  clientName: string | null;
}

export interface PersonalTaxPaymentData {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  paidAt: Date;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/** Pagamento di una fattura AZIENDALE incassato sul conto aziendale dell'utente, in sola lettura. */
export interface CompanyPaymentRow {
  paymentId: string;
  paymentDate: Date;
  amount: number;
  invoiceNumber: string | null;
  clientName: string | null;
  /** Chi ha emesso la fattura collegata — può essere un altro utente. */
  issuedByName: string | null;
}

export interface PersonalFinanceStats {
  /** Emesso nell'anno: solo le fatture personali (≠ cancelled). */
  invoiced: number;
  /** Incassato nell'anno (personale + aziendale). */
  collected: number;
  collectedPersonal: number;
  collectedCompany: number;
  /** Da accantonare: incassato personale × rate personale + aziendale × rate aziendale. */
  taxAccrued: number;
  /** Versamenti tasse registrati nell'anno. */
  taxPaid: number;
  /** Accantonato − versato (può essere negativo se si è versato di più). */
  taxDue: number;
  /** Incassato − accantonato: il "tuo" netto. */
  net: number;
}

/** Incassato di un mese (0-11), separato per origine (per il grafico stacked). */
export interface MonthlyCollected {
  month: number;
  personal: number;
  company: number;
}

export interface TaxRates {
  personalTaxRate: number | null;
  companyTaxRate: number | null;
}

/** Conto selezionabile come principale/tasse (senza saldo: solo anagrafica). */
export interface PickableAccount {
  id: string;
  name: string;
  type: string;
  ownerUserId: string | null;
}

/** Conto scelto, col saldo derivato (null se non più visibile all'utente). */
export interface SelectedAccount {
  id: string;
  name: string;
  ownerUserId: string | null;
  balance: number | null;
}

/** Configurazione conti della pagina: selezionabili + i 4 scelti (personale/aziendale × principale/tasse). */
export interface PersonalAccountsView {
  pickable: PickableAccount[];
  personalMain: SelectedAccount | null;
  personalTax: SelectedAccount | null;
  companyMain: SelectedAccount | null;
  companyTax: SelectedAccount | null;
}

/** Aggregato completo della pagina finanza personale per l'anno selezionato. */
export interface PersonalFinanceOverview {
  year: number;
  rates: TaxRates;
  stats: PersonalFinanceStats;
  monthly: MonthlyCollected[];
  /** Fatture personali EMESSE nell'anno (per issueDate), col nome cliente. */
  invoices: PersonalInvoiceRow[];
  /** Fatture aziendali INCASSATE sul conto aziendale dell'utente nell'anno, read-only. */
  companyPayments: CompanyPaymentRow[];
  /** Falso se l'azienda fattura come azienda: gli incassi aziendali non sono della persona. */
  companyIncomeEnabled: boolean;
  taxPayments: PersonalTaxPaymentData[];
  /** Tutti i clienti personali attivi (per i select). */
  clients: PersonalClientData[];
  /** Numero suggerito per la prossima fattura (modificabile). */
  suggestedNumber: string;
  /** Conti: selezionabili + conto principale/tasse scelti coi saldi. */
  accounts: PersonalAccountsView;
}
