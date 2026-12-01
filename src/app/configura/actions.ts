"use server";

import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { RateLimitedError } from "@/lib/errors";
import { SetupAlreadyDoneError, SetupTokenError, needsSetup, performFirstSetup } from "@/modules/setup/setup.service";

export interface SetupFormState {
  error?: string;
  /** Errori per campo (solo messaggi, mai i valori). */
  fieldErrors?: Partial<Record<"organizationName" | "name" | "email" | "password" | "token", string>>;
  /** I campi gia' scritti, rimessi nel modulo dopo un errore: mai la password. */
  values?: { organizationName: string; name: string; email: string };
}

type Field = "organizationName" | "name" | "email" | "password" | "token";
const FIELDS: readonly string[] = ["organizationName", "name", "email", "password"];

/** Primo avvio: crea l'azienda e il primo amministratore, poi manda al login. */
export async function performSetupAction(_prev: SetupFormState, formData: FormData): Promise<SetupFormState> {
  if (!(await needsSetup())) return { error: "Questa installazione è già configurata." };

  const text = (key: string) => {
    const v = formData.get(key);
    return typeof v === "string" ? v : "";
  };
  const values = { organizationName: text("organizationName").slice(0, 254), name: text("name").slice(0, 254), email: text("email").slice(0, 254) };

  try {
    await performFirstSetup(
      { organizationName: text("organizationName"), name: text("name"), email: text("email"), password: text("password") },
      { ip: await clientIpFromHeaders(), token: text("token") },
    );
  } catch (error) {
    if (error instanceof SetupAlreadyDoneError) return { error: "Questa installazione è già configurata." };
    if (error instanceof SetupTokenError) return { values, fieldErrors: { token: error.message }, error: "Controlla i campi evidenziati." };
    if (error instanceof RateLimitedError) return { values, error: "Troppi tentativi. Riprova tra un po'." };
    if (error instanceof ZodError) {
      const fieldErrors: NonNullable<SetupFormState["fieldErrors"]> = {};
      for (const issue of error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && FIELDS.includes(key) && !fieldErrors[key as Field]) fieldErrors[key as Field] = issue.message;
      }
      return { values, fieldErrors, error: "Controlla i campi evidenziati." };
    }
    throw error;
  }
  redirect("/login");
}
