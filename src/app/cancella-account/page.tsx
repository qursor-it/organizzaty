import { PublicAuthCard } from "@/components/public-auth-card";
import { RequestErasureForm } from "./form";

export const metadata = { title: "Cancella il tuo account", robots: { index: false } };

export default function RequestErasurePage() {
  return (
    <PublicAuthCard title="Cancella il tuo account" description="Scrivi l'email dell'account da cancellare">
      <RequestErasureForm />
    </PublicAuthCard>
  );
}
