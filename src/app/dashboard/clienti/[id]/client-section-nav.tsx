import { SectionNav, type SectionNavItem } from "../../_components/section-nav";

/** Sezioni nell'ordine in cui stanno in pagina su mobile: prima la colonna
 * principale, poi il rail. */
const ALL_SECTIONS: SectionNavItem[] = [
  { id: "timeline", label: "Timeline" },
  { id: "preventivi", label: "Preventivi" },
  { id: "fatture", label: "Fatture" },
  { id: "incassi", label: "Incassi" },
  { id: "incassi-ricorrenti", label: "Ricorrenti" },
  { id: "attivita", label: "Attività" },
  { id: "note", label: "Note" },
  { id: "knowledge", label: "Knowledge" },
  { id: "comunicazioni", label: "Comunicazioni" },
  { id: "dati", label: "Dati" },
  { id: "contatti", label: "Contatti" },
  { id: "allegati", label: "Allegati" },
  { id: "condivisioni", label: "Condivisioni" },
  { id: "eventi", label: "Eventi" },
  { id: "tag", label: "Tag" },
];

/** Barra delle sezioni della scheda cliente (v. SectionNav), solo sotto `lg`. */
export function ClientSectionNav({
  canQuotes,
  canInvoices,
  canPayments,
  canRecurringIncomes,
  canActivity,
  canShares,
  canEvents,
}: {
  /** Gli stessi flag con cui la pagina decide se renderizzare la card: un chip
   * che porta a un'ancora inesistente non farebbe niente. */
  canQuotes: boolean;
  canInvoices: boolean;
  canPayments: boolean;
  canRecurringIncomes: boolean;
  canActivity: boolean;
  canShares: boolean;
  canEvents: boolean;
}) {
  const enabled: Record<string, boolean> = {
    preventivi: canQuotes,
    fatture: canInvoices,
    incassi: canPayments,
    "incassi-ricorrenti": canRecurringIncomes,
    attivita: canActivity,
    condivisioni: canShares,
    eventi: canEvents,
  };
  return <SectionNav sections={ALL_SECTIONS.filter((s) => enabled[s.id] ?? true)} />;
}
