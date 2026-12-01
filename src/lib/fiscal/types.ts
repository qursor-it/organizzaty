/** Regime fiscale rilevante per il calcolo documenti (snapshot emittente). */
export type IssuerTaxRegime = "forfettario" | "ordinario";

const ISSUER_TAX_REGIME_LABEL: Record<IssuerTaxRegime, string> = {
  forfettario: "Forfettario",
  ordinario: "Ordinario",
};

/** Etichetta del regime salvato sul documento (un valore sconosciuto resta com'è). */
export function issuerTaxRegimeLabel(regime: string): string {
  return ISSUER_TAX_REGIME_LABEL[regime as IssuerTaxRegime] ?? regime;
}

export interface DocumentTotalsInput {
  /** Somma dei lineTotal delle righe (al netto sconti riga). */
  subtotalAmount: number;
  /** Sconto a livello documento. */
  discountAmount?: number;
  /** Regime dell'emittente (snapshot). */
  issuerTaxRegime: IssuerTaxRegime;
  /** % rivalsa INPS/cassa (0 = nessuno). */
  contributoPrevidenzialeRate?: number;
  /** Aliquota IVA % (forzata a 0 per i forfettari). */
  taxRate?: number;
  /** Marca da bollo applicata manualmente. */
  marcaDaBolloApplied?: boolean;
  /** Importo marca da bollo (default 2.00). */
  marcaDaBolloAmount?: number;
}

export interface DocumentTotals {
  subtotalAmount: number;
  discountAmount: number;
  /** Imponibile al netto dello sconto documento. */
  taxableBeforeContribution: number;
  contributoPrevidenzialeRate: number;
  contributoPrevidenzialeAmount: number;
  /** Base su cui si calcola l'IVA (imponibile + contributo). */
  taxableBase: number;
  taxRate: number;
  taxAmount: number;
  marcaDaBolloApplied: boolean;
  marcaDaBolloAmount: number;
  totalAmount: number;
}
