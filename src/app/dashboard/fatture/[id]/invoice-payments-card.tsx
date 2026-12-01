import { CircleDollarSign } from "lucide-react";
import { formatRome } from "@/lib/datetime";
import { formatEur } from "@/lib/format";
import { StatusBadge, statusLabel } from "@/lib/status-badge";
import type { PaymentData } from "@/modules/payments/payment.types";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard } from "../../_components/section-card";
import { ReceiveExpectedDialog } from "./receive-expected-dialog";

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

/**
 * Card «Incassi»: gli incassi collegati alla fattura, ricevuti e attesi, con
 * data, metodo e conto. Si registrano dal pannello in alto; un atteso si
 * conferma dalla sua riga («Segna ricevuto»), così resta un incasso solo.
 */
export function InvoicePaymentsCard({
  payments,
  collect,
  invoiceClosed,
  marcaDaBolloAmount = 0,
}: {
  payments: PaymentData[];
  /** Comandi d'incasso: solo per chi gestisce fatture, incassi e conti. */
  collect: { accounts: { id: string; name: string }[]; defaultDate: string } | null;
  /** Fattura pagata o annullata: un atteso rimasto non si conferma più. */
  invoiceClosed: boolean;
  /** Marca da bollo della fattura (0 se non applicata). */
  marcaDaBolloAmount?: number;
}) {
  return (
    <SectionCard id="incassi" title="Incassi" icon={CircleDollarSign} count={payments.length}>
      {payments.length === 0 ? (
        <EmptyState
          title="Nessun incasso registrato"
          hint="Registra acconti e saldo dal pannello in alto: ogni incasso crea il movimento sul conto."
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {payments.map((p) => {
            const date = p.paymentDate ?? p.expectedDate;
            const when = date
              ? `${p.status === "received" ? "ricevuto il" : "atteso il"} ${formatRome(date, LONG_DATE)}`
              : null;
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {p.notes || statusLabel("paymentMethod", p.method)}
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {[when, statusLabel("paymentMethod", p.method), p.receivedAccountName]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                  {p.status === "expected" && collect ? (
                    invoiceClosed ? (
                      <span className="text-xs text-muted-foreground">fattura già chiusa</span>
                    ) : (
                      <ReceiveExpectedDialog
                        paymentId={p.id}
                        label={p.notes || statusLabel("paymentMethod", p.method)}
                        amount={p.amount}
                        accounts={collect.accounts}
                        defaultDate={collect.defaultDate}
                        marcaDaBolloAmount={marcaDaBolloAmount}
                      />
                    )
                  ) : null}
                  <StatusBadge kind="payment" value={p.status} />
                  <span className="text-right text-sm font-medium tabular-nums sm:w-28">
                    {formatEur(p.amount)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
