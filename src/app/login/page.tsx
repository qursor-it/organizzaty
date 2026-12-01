import Image from "next/image";
import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { isRegistrationOpen } from "@/modules/registration/registration.settings";
import { needsSetup } from "@/modules/setup/setup.service";
import { LoginForm } from "./login-form";
import { dropDeadSupportCookie } from "@/modules/support/support.stale";

// La pagina legge il database (controllo del primo avvio): non va mai prerenderizzata alla build.
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reimpostata?: string; invitoAccettato?: string; registrato?: string; uscito?: string; error?: string; totpDisattivato?: string }>;
}) {
  // Installazione self-hosted senza utenti: prima la configurazione iniziale (nell'hosting e' sempre falso).
  if (await needsSetup()) redirect("/configura");
  const { reimpostata, invitoAccettato, registrato, uscito, error, totpDisattivato } = await searchParams;
  // I parametri restano: dopo la pulizia l'utente ritrova lo stesso messaggio.
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ reimpostata, invitoAccettato, registrato, uscito, error, totpDisattivato })) if (value) params.set(key, value);
  await dropDeadSupportCookie(params.size > 0 ? `/login?${params}` : "/login");
  const user = await getCurrentUser();
  // /dashboard smista per device (telefono → vista mobile planner).
  if (user) redirect("/dashboard");

  // Il link "Crea un account" c'e' solo con la registrazione aperta.
  // La pagina di accesso non deve mai dare 500 per decidere se mostrare un link: se la lettura fallisce, niente link.
  let signupOpen = false;
  try {
    signupOpen = await isRegistrationOpen("email");
  } catch (error) {
    console.error("[login] stato della registrazione non letto:", error instanceof Error ? error.name : "errore");
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <Image
            src="/logo-icon.svg"
            alt="Organizzaty"
            width={48}
            height={48}
            className="mx-auto mb-2 rounded-lg"
          />
          <CardTitle className="text-2xl">Organizzaty</CardTitle>
          <CardDescription>Accedi al centro operativo di Qursor</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm
            passwordChanged={reimpostata === "1"}
            accountCreated={invitoAccettato === "1" || registrato === "1"}
            leftOrganization={uscito === "1" || uscito === "2"}
            accountKept={uscito === "2"}
            totpDisabled={totpDisattivato === "1"}
            oauthError={typeof error === "string" && error !== "" ? error : undefined}
            signupOpen={signupOpen}
          />
        </CardContent>
      </Card>
    </div>
  );
}
