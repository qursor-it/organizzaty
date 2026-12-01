import { notFound } from "next/navigation";
import { PublicAuthCard } from "@/components/public-auth-card";
import { needsSetup, setupTokenRequired } from "@/modules/setup/setup.service";
import { SetupForm } from "./form";

export const metadata = { title: "Prima configurazione", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function SetupPage({ searchParams }: { searchParams?: Promise<{ token?: string | string[] }> } = {}) {
  if (!(await needsSetup())) notFound();
  const raw = (await searchParams)?.token;
  const token = (Array.isArray(raw) ? raw[0] : raw) ?? "";

  return (
    <PublicAuthCard
      title="Prima configurazione"
      description="Il primo account diventa l'amministratore di questa installazione."
    >
      <SetupForm tokenRequired={setupTokenRequired()} initialToken={token} />
    </PublicAuthCard>
  );
}
