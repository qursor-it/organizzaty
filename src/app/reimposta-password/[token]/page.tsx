import { PublicAuthCard } from "@/components/public-auth-card";
import { peekPasswordReset } from "@/modules/password-reset/password-reset.service";
import { InvalidResetLink, ResetPasswordForm } from "./form";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";

// Il token sta nell'indirizzo: la pagina non si indicizza (le intestazioni no-referrer e
// no-store sono in next.config.ts) e non porta il token in nessun link.
export const metadata = { title: "Nuova password", robots: { index: false } };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Rimanda a /password-dimenticata e non a questa pagina: il token del link non deve finire in un parametro `next`.
  // Chi apre il link con un cookie di supporto morto riapre il link dell'email dopo la pulizia.
  await dropDeadSupportCookie("/password-dimenticata");
  const state = await peekPasswordReset(token);
  return (
    <PublicAuthCard
      title="Nuova password"
      description={state === "valid" ? "Scegli la password per il tuo accesso" : undefined}
    >
      {state === "valid" ? <ResetPasswordForm token={token} /> : <InvalidResetLink />}
    </PublicAuthCard>
  );
}
