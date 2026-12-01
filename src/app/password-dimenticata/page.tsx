import { PublicAuthCard } from "@/components/public-auth-card";
import { ForgotPasswordForm } from "./form";

export const metadata = { title: "Password dimenticata", robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <PublicAuthCard title="Password dimenticata" description="Scrivi l'email del tuo account">
      <ForgotPasswordForm />
    </PublicAuthCard>
  );
}
