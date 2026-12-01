"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/platform/as-platform";
import { createOrganizationWithOwner } from "@/modules/platform/organization-create.service";
import type { OrganizationOverridesInput } from "@/modules/subscriptions/subscription.schema";

/** Azione server del form "Nuova azienda": l'amministratore viene sempre da `requirePlatformAdmin()`. */

export interface CreateOrganizationState {
  ok?: boolean;
  error?: string;
  organizationId?: string;
  /** Presente solo senza SMTP: il link dell'invito, mostrato questa volta e mai piu'. */
  link?: string | null;
  emailSent?: boolean;
}

const GIB = 1024 ** 3;

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function messageOf(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "Valori non validi";
  return error instanceof Error ? error.message : "Operazione non riuscita";
}

/** Un limite facoltativo: vuoto = come la fascia, "nessun limite" = senza tetto, altrimenti un intero >= 0. */
function limitField(formData: FormData, key: string, scale: number): number | "unlimited" | undefined {
  if (formData.get(`${key}Unlimited`) === "on") return "unlimited";
  const raw = text(formData, key).trim();
  if (raw === "") return undefined;
  if (!/^\d{1,12}$/.test(raw)) throw new Error('I limiti sono numeri interi, oppure "nessun limite"');
  return Number(raw) * scale;
}

export async function createOrganizationAction(
  _prev: CreateOrganizationState,
  formData: FormData,
): Promise<CreateOrganizationState> {
  const admin = await requirePlatformAdmin();
  try {
    let start: { kind: "trial" } | { kind: "active"; periodEndsAt: Date | null } = { kind: "trial" };
    if (text(formData, "startKind") === "active") {
      const raw = text(formData, "periodEndsAt").trim();
      let periodEndsAt: Date | null = null;
      if (raw !== "") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("Data non valida");
        periodEndsAt = new Date(`${raw}T23:59:59.000Z`);
        if (Number.isNaN(periodEndsAt.getTime())) throw new Error("Data non valida");
      }
      start = { kind: "active", periodEndsAt };
    }

    const limits: OrganizationOverridesInput = {};
    const storage = limitField(formData, "storageGb", GIB);
    const users = limitField(formData, "users", 1);
    if (storage !== undefined) limits.storageBytes = storage;
    if (users !== undefined) limits.users = users;

    const planKey = text(formData, "planKey").trim();
    const result = await createOrganizationWithOwner(admin, {
      name: text(formData, "name"),
      ownerName: text(formData, "ownerName"),
      ownerEmail: text(formData, "ownerEmail"),
      invoicingMode: text(formData, "invoicingMode") === "azienda" ? "azienda" : "professionista",
      start,
      planKey: planKey === "" ? undefined : planKey,
      limits: Object.keys(limits).length > 0 ? limits : undefined,
    });
    revalidatePath("/piattaforma");
    return {
      ok: true,
      organizationId: result.organizationId,
      link: result.invitation.link,
      emailSent: result.invitation.emailSent,
    };
  } catch (error) {
    return { error: messageOf(error) };
  }
}
