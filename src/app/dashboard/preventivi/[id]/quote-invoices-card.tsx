import { Receipt } from "lucide-react";
import type { QuoteStatus } from "@/generated/prisma/client";
import { formatRome } from "@/lib/datetime";
import { formatEur } from "@/lib/format";
import type { InvoiceListItem } from "@/modules/invoices/invoice.types";
import { EmptyState } from "../../_components/empty-state";
import { SectionCard, SectionLinkList } from "../../_components/section-card";

/**
 * Card «Fatturazione»: le fatture nate da questo preventivo, con stato e
 * incassato. Vuota, dice come arrivarci invece di restare muta.
 */
export function QuoteInvoicesCard({
  status,
  invoices,
}: {
  status: QuoteStatus;
  invoices: InvoiceListItem[];
}) {
  return (
    <SectionCard id="fatturazione" title="Fatturazione" icon={Receipt} count={invoices.length}>
      {invoices.length === 0 ? (
        <EmptyState
          title="Nessuna fattura collegata"
          hint={
            status === "accepted"
              ? "Crea la fattura dalle azioni in alto: righe e importi arrivano dal preventivo."
              : "La fattura si crea quando il preventivo è accettato, con righe e importi già compilati."
          }
        />
      ) : (
        <SectionLinkList
          empty=""
          items={invoices.map((inv) => ({
            id: inv.id,
            href: `/dashboard/fatture/${inv.id}`,
            primary: inv.number,
            secondary: [
              formatEur(inv.totalAmount),
              inv.paidAmount > 0 ? `incassati ${formatEur(inv.paidAmount)}` : null,
              inv.dueDate ? `scad. ${formatRome(inv.dueDate, { day: "2-digit", month: "2-digit" })}` : null,
            ]
              .filter(Boolean)
              .join(" · "),
            badge: inv.status,
            badgeKind: "invoice",
          }))}
        />
      )}
    </SectionCard>
  );
}
