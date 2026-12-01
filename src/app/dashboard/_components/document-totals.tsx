import { formatEur } from "@/lib/format";

/**
 * Blocco totali di un documento (preventivo, fattura), allineato a destra
 * sotto le righe. Mostra solo le voci che il documento ha davvero: sconto di
 * testata, contributo previdenziale, IVA e marca da bollo compaiono se diversi
 * da zero. L'ordine è quello del calcolo (`computeDocumentTotals`).
 */
export function DocumentTotals({
  totals,
  currency,
}: {
  totals: {
    subtotalAmount: number;
    discountAmount: number;
    contributoPrevidenzialeRate: number;
    contributoPrevidenzialeAmount: number;
    taxRate: number;
    taxAmount: number;
    marcaDaBolloApplied: boolean;
    marcaDaBolloAmount: number;
    totalAmount: number;
  };
  currency: string;
}) {
  const rows: { label: string; value: number }[] = [
    { label: "Imponibile", value: totals.subtotalAmount },
  ];
  if (totals.discountAmount > 0) rows.push({ label: "Sconto", value: -totals.discountAmount });
  if (totals.contributoPrevidenzialeAmount > 0) {
    rows.push({
      label: `Contributo prev. ${totals.contributoPrevidenzialeRate}%`,
      value: totals.contributoPrevidenzialeAmount,
    });
  }
  if (totals.taxAmount > 0) rows.push({ label: `IVA ${totals.taxRate}%`, value: totals.taxAmount });
  if (totals.marcaDaBolloApplied && totals.marcaDaBolloAmount > 0) {
    rows.push({ label: "Marca da bollo", value: totals.marcaDaBolloAmount });
  }

  return (
    <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm">
      {rows.map((r) => (
        <div key={r.label} className="flex justify-between gap-4 text-muted-foreground">
          <dt>{r.label}</dt>
          <dd className="tabular-nums">{formatEur(r.value)}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-4 border-t pt-2">
        <dt className="font-medium">
          Totale <span className="text-xs font-normal text-muted-foreground">{currency}</span>
        </dt>
        <dd className="text-lg font-semibold tabular-nums">{formatEur(totals.totalAmount)}</dd>
      </div>
    </dl>
  );
}
