import { PublicAuthCard } from "@/components/public-auth-card";
import { peekAccountErasure } from "@/modules/account-erasure/account-erasure.service";
import { ConfirmErasureForm, InvalidErasureLink } from "./form";

// Il token sta nell'indirizzo: la pagina non si indicizza e non lo porta in nessun link. Aprirla non cancella nulla.
export const metadata = { title: "Cancella il tuo account", robots: { index: false } };

export default async function ConfirmErasurePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const state = await peekAccountErasure(token);
  return (
    <PublicAuthCard
      title="Cancella il tuo account"
      description={state === "valid" ? "La cancellazione è definitiva" : undefined}
    >
      {state === "valid" ? <ConfirmErasureForm token={token} /> : <InvalidErasureLink expired={state === "expired"} />}
    </PublicAuthCard>
  );
}
