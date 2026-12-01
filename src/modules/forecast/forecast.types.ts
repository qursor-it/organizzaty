export interface ForecastOptions {
  months: number;
  includeInvoices: boolean;
  includeExpectedPayments: boolean;
  includeOpenQuotes: boolean;
  includeFixedCosts: boolean;
  includeRecurringIncomes: boolean;
  excludeTaxAccounts: boolean;
}

export interface DatedAmount {
  amount: number;
  date: Date | null;
}

/** Fattura da incassare: l'id serve ad annullare il doppio conteggio col pagamento expected collegato. */
export interface InvoiceReceivableInput extends DatedAmount {
  id: string;
}

/** Pagamento expected: invoiceId serve ad annullare il doppio conteggio con la fattura collegata. */
export interface ExpectedPaymentInput extends DatedAmount {
  invoiceId: string | null;
}

/** Ricorrenza (costo fisso o incasso ricorrente) espansa per occorrenza reale, non spalmata. */
export interface RecurringAmountInput {
  amount: number;
  frequency: "monthly" | "quarterly" | "semiannual" | "annual";
  startDate: Date | null;
  endDate: Date | null;
}

export interface ForecastInputs {
  startingBalance: number;
  invoices: InvoiceReceivableInput[]; // da incassare (total - paid), bucket per dueDate
  expectedPayments: ExpectedPaymentInput[]; // pagamenti expected, bucket per expectedDate
  openQuotes: DatedAmount[]; // preventivi sent, bucket per validUntil
  fixedCosts: RecurringAmountInput[];
  recurringIncomes: RecurringAmountInput[];
}

export interface ForecastMonth {
  month: string; // YYYY-MM
  startBalance: number;
  inflows: number;
  outflows: number;
  endBalance: number;
  negative: boolean;
}

export interface ForecastResult {
  startingBalance: number;
  months: ForecastMonth[];
}
