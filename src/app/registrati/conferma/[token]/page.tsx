import { PublicAuthCard } from "@/components/public-auth-card";
import { getCurrentUser } from "@/lib/auth";
import { previewRegistration, type RegistrationPreview } from "@/modules/registration/registration.service";
import { isRegistrationOpen } from "@/modules/registration/registration.settings";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";
import { ConfirmNotice, ConfirmRegistrationForm, type NoticeState } from "./form";

// Il token sta nell'indirizzo: la pagina non si indicizza (le intestazioni no-referrer e no-store
// sono in next.config.ts) e non porta il token in nessun link.
export const metadata = { title: "Conferma la registrazione", robots: { index: false } };

type Outcome = RegistrationPreview | { state: Extract<NoticeState, "closed" | "logged_in" | "error"> };

/**
 * In GET non si consuma e non si scrive niente. Se il controllo stesso fallisce si dice solo "riprova", mai un 500.
 * Chi e' gia' dentro con un account non vede il modulo: aprire il link non deve ne' consumarlo ne' cambiare utente.
 */
async function resolve(token: string): Promise<Outcome> {
  try {
    if (await getCurrentUser()) return { state: "logged_in" };
    if (!(await isRegistrationOpen("email"))) return { state: "closed" };
    return await previewRegistration(token);
  } catch (error) {
    console.error("[registrati] controllo del link non riuscito:", error instanceof Error ? error.name : "errore");
    return { state: "error" };
  }
}

export default async function ConfirmRegistrationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Rimanda a /registrati e non a questa pagina: il token del link non deve finire in un parametro `next`.
  await dropDeadSupportCookie("/registrati");
  const result = await resolve(token);

  if (result.state !== "valid") {
    return (
      <PublicAuthCard title="Conferma la registrazione">
        <ConfirmNotice state={result.state} token={token} />
      </PublicAuthCard>
    );
  }
  return (
    <PublicAuthCard title="Conferma la registrazione" description="Scegli la password per creare il tuo account">
      <ConfirmRegistrationForm
        token={token}
        name={result.name}
        email={result.email}
        organizationName={result.organizationName}
      />
    </PublicAuthCard>
  );
}
