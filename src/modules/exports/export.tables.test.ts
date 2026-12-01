import { describe, expect, it } from "vitest";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";
import { RLS_EXEMPT_MODELS, RLS_MEMBERSHIP_MODELS } from "@/lib/db/rls-models";
import { TABLE_CLASSES } from "./export.tables";

/**
 * Il registro, senza database. Il confronto con il catalogo vero (ogni tabella
 * di `public` classificata, ordine delle FK, tabella nuova che fa fallire
 * `planTables`) sta in export.tables.integration.test.ts.
 */
/** Tabelle di piattaforma di B5, escluse dall'archivio. */
const PLATFORM_B5 = ["PlatformAdmin", "UserTotp", "TotpRecoveryCode", "PlatformAuditLog", "PendingRegistration", "LegalAcceptance", "OrganizationDeletion", "AccountErasureToken", "PendingStorageOp", "PendingUserErasure"];

describe("TABLE_CLASSES", () => {
  const byKind = (kind: string) =>
    Object.entries(TABLE_CLASSES)
      .filter(([, c]) => c.kind === kind)
      .map(([t]) => t)
      .sort();

  it("le tabelle d'azienda sono ORGANIZATION_MODELS meno ExportJob, CollabDoc, Subscription, Invitation e SupportAccessGrant", () => {
    expect(byKind("organization")).toEqual(
      [...ORGANIZATION_MODELS].filter((m) => m !== "ExportJob" && m !== "ImportJob" && m !== "CollabDoc" && m !== "Subscription" && m !== "Invitation" && m !== "SupportAccessGrant").sort(),
    );
  });

  it("le globali sono quelle senza policy RLS, tranne le tabelle di piattaforma escluse", () => {
    expect(byKind("global")).toEqual([...Object.keys(RLS_EXEMPT_MODELS), ...Object.keys(RLS_MEMBERSHIP_MODELS)].filter((m) => m !== "Plan" && m !== "PlatformSettings" && m !== "PasswordResetToken" && !PLATFORM_B5.includes(m)).sort());
    expect(byKind("global")).toEqual(["Organization", "User", "UserProfile"]);
  });

  it("le escluse hanno tutte un motivo", () => {
    expect(byKind("excluded")).toEqual(["AccountErasureToken", "CollabDoc", "ExportJob", "ImportJob", "Invitation", "LegalAcceptance", "OrganizationDeletion", "PasswordResetToken", "PendingRegistration", "PendingStorageOp", "PendingUserErasure", "Plan", "PlatformAdmin", "PlatformAuditLog", "PlatformSettings", "RateLimitBucket", "Subscription", "SupportAccessGrant", "TotpRecoveryCode", "UserTotp", "_prisma_migrations"]);
    for (const [t, c] of Object.entries(TABLE_CLASSES)) if (c.kind === "excluded") expect(c.reason, t).toBeTruthy();
  });
});
