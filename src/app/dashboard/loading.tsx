import { ListPageSkeleton } from "./_components/page-skeletons";

/**
 * Stato di caricamento istantaneo per tutte le pagine del dashboard: mostra uno
 * scheletro mentre il Server Component recupera i dati, invece di lasciare la
 * pagina precedente bloccata fino al termine del fetch.
 */
export default function DashboardLoading() {
  return <ListPageSkeleton />;
}
