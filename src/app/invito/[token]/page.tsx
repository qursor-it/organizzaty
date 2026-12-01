import { PublicAuthCard } from "@/components/public-auth-card";
import { statusLabel } from "@/lib/status-badge";
import { peekInvitation, type InvitationPeek } from "@/modules/invitations/invitation.accept";
import { AcceptInvitationForm, InvitationNotice } from "./accept-form";

// Il token sta nell'indirizzo: la pagina non si indicizza (le intestazioni no-referrer e no-store
// sono in next.config.ts) e non porta il token in nessun link.
export const metadata = { title: "Invito", robots: { index: false } };

/** Se il controllo stesso fallisce (per esempio manca il piano dell'azienda) si dice solo "riprova", mai un 500. */
async function peek(token: string): Promise<InvitationPeek | { state: "error" }> {
  try {
    return await peekInvitation(token);
  } catch (error) {
    console.error("[invito] controllo non riuscito:", error instanceof Error ? error.name : "errore");
    return { state: "error" };
  }
}

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await peek(token);

  if (result.state !== "valid") {
    return (
      <PublicAuthCard title="Invito">
        <InvitationNotice state={result.state} />
      </PublicAuthCard>
    );
  }

  const role = statusLabel("role", result.role).toLowerCase();
  const who = result.inviterName ? `${result.inviterName} ti ha invitato` : "Sei stato invitato";
  return (
    <PublicAuthCard
      title={`Entra in ${result.organizationName}`}
      description={`${who} come ${role}. Scegli la password per creare il tuo account.`}
    >
      <AcceptInvitationForm token={token} defaultName={result.name} email={result.email} />
    </PublicAuthCard>
  );
}
