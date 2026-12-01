import { notFound } from "next/navigation";

// Next manda gli indirizzi senza rotta al not-found di primo livello, fuori dal
// layout: questo catch-all (ultimo per precedenza) li tiene nel dashboard, così
// /dashboard/qualcosa-che-non-esiste mostra la 404 con la sidebar.
export default function DashboardCatchAll() {
  notFound();
}
