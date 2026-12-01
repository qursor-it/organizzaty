import { redirect } from "next/navigation";
import { PublicAuthCard } from "@/components/public-auth-card";
import { getCurrentUser } from "@/lib/auth";
import { contactEmail } from "@/modules/registration/registration.constants";
import { captchaSiteKey } from "@/modules/registration/registration.captcha";
import { getRegistrationState, isRegistrationOpen } from "@/modules/registration/registration.settings";
import { RegistrationForm } from "./form";

export const metadata = { title: "Crea un account", robots: { index: false } };

export default async function RegistrationPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  const open = await isRegistrationOpen("email");
  const state = open ? await getRegistrationState() : null;

  const contact = contactEmail();

  if (!state?.terms || !state.privacy) {
    return (
      <PublicAuthCard title="Crea un account">
        <div className="space-y-3 text-center text-sm">
          <p>Le registrazioni non sono ancora aperte.</p>
          <p className="text-muted-foreground">
            {contact ? (
              <>
                Per saperne di più scrivi a{" "}
                <a href={`mailto:${contact}`} className="text-primary hover:underline">
                  {contact}
                </a>
                .
              </>
            ) : (
              "Per saperne di più rivolgiti a chi gestisce questa installazione."
            )}
          </p>
        </div>
      </PublicAuthCard>
    );
  }

  return (
    <PublicAuthCard title="Crea un account" description="Prova Organizzaty con la tua azienda">
      <RegistrationForm termsUrl={state.terms.url} privacyUrl={state.privacy.url} captchaSiteKey={captchaSiteKey()} contactEmail={contact} />
    </PublicAuthCard>
  );
}
