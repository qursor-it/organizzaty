import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Modelli senza policy RLS (fase B1), con il motivo. Un modello con
 * organizationId non puo' stare qui: rls-models.test.ts lo verifica.
 */
export const RLS_EXEMPT_MODELS: Record<string, string> = {
  Organization: "e' l'azienda stessa: non ha organizationId, il suo id e' il valore del contesto",
  PasswordResetToken:
    "token di piattaforma legato a User, non a un'azienda; lo legge solo hub_platform",
  PlatformAdmin: "amministratori della piattaforma (B5): senza organizationId, la scrive e la legge solo hub_platform",
  UserTotp: "secondo fattore dell'amministratore (B5): legato a User, non a un'azienda; hub_app non ha privilegi",
  TotpRecoveryCode: "codici di recupero del secondo fattore (B5): legati a UserTotp, non a un'azienda; hub_app non ha privilegi",
  PlatformAuditLog: "registro delle azioni di piattaforma (B5): azienda toccata come semplice id, senza FK; append-only per privilegi, hub_app non lo vede",
  PendingRegistration:
    "registrazione in attesa di conferma (C1): senza organizationId, l'azienda nasce alla conferma; la legge e la scrive solo hub_platform",
  LegalAcceptance: "accettazione dei testi legali (C1): legata a User e non a un'azienda; la legge e la scrive solo hub_platform",
  OrganizationDeletion: "registro delle cancellazioni di azienda (C2): organizationId e' un id opaco senza FK, sopravvive all'azienda; lo legge e lo scrive solo hub_platform",
  AccountErasureToken: "link di cancellazione dell'account (C2): legato a User, solo hash; hub_app non ha privilegi",
  PendingStorageOp: "coda delle operazioni sullo storage (C2): di piattaforma, la usa solo hub_platform",
  PendingUserErasure: "persone da cancellare dopo un ripristino (C2): di piattaforma, la usa solo hub_platform",
  Plan: "catalogo globale delle fasce: tabella di piattaforma, hub_app la legge soltanto",
  PlatformSettings: "una riga di impostazioni di piattaforma (id = platform): hub_app la legge soltanto",
};

/**
 * Modelli senza organizationId ma con una policy propria, per membership (C1, task 11c):
 * visibili all'azienda del contesto solo se ne sono membri. Niente hub_organization_isolation.
 * User: SELECT e UPDATE (migration 20261017090000_user_visibility_policy), nessun INSERT.
 * UserProfile: SELECT, UPDATE e INSERT con WITH CHECK (migration 20261017090100_user_profile_visibility_policy),
 * perche' le upsert di profilo e firma creano la riga. Nessun DELETE per hub_app su nessuno dei due.
 */
export const RLS_MEMBERSHIP_MODELS: Record<string, { policies: string[]; reason: string; column?: string }> = {
  User: {
    policies: ["hub_user_visibility", "hub_user_visibility_update"],
    reason:
      "un utente puo' appartenere a piu' aziende tramite Membership: lo vede solo chi ha una membership nell'azienda del contesto (anche disattivato), hub_app non lo crea ne' lo cancella; platformDb e il superuser ignorano la policy",
  },
  UserProfile: {
    policies: ["hub_user_profile_visibility", "hub_user_profile_visibility_update", "hub_user_profile_visibility_insert"],
    column: "userId",
    reason:
      "profilo dell'utente (firma, Discord, Google Calendar): stessa regola di User sulla colonna userId, in piu' l'INSERT con lo stesso predicato perche' le upsert di profilo e firma creano la riga se manca; nessun DELETE per hub_app",
  },
};

/**
 * Modelli con una colonna `organizationId` che NON e' il contesto d'azienda: e' l'azienda
 * toccata da un'azione, come semplice id senza FK ne' default. Non sono d'azienda: niente
 * policy, niente estensione di db.ts, e stanno in RLS_EXEMPT_MODELS.
 */
export const ORGANIZATION_ID_IS_NOT_TENANT: Record<string, string> = {
  PlatformAuditLog: "organizationId e' l'azienda toccata dall'azione di piattaforma, non il contesto di chi legge",
  OrganizationDeletion: "organizationId e' l'azienda da cancellare, id opaco senza FK: la riga sopravvive all'azienda",
  PendingUserErasure: "organizationId e' l'azienda lasciata dalla persona, id opaco senza FK e senza default",
};

export interface SchemaModel {
  /** Nome del modello Prisma. */
  name: string;
  /** Nome della tabella: `@@map` se c'e', altrimenti il nome del modello. */
  table: string;
  hasOrganizationId: boolean;
}

/**
 * Legge i modelli da `prisma/schema.prisma`. Il client generato non espone il
 * DMMF a runtime, e `@prisma/internals` non e' installato: lo schema e' la
 * fonte, e basta una lettura per righe.
 */
export function readSchemaModels(schemaPath = join(process.cwd(), "prisma", "schema.prisma")): SchemaModel[] {
  const schema = readFileSync(schemaPath, "utf8");
  return [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, name, body]) => ({
    name,
    table: body.match(/^\s*@@map\("([^"]+)"\)/m)?.[1] ?? name,
    hasOrganizationId: !(name in ORGANIZATION_ID_IS_NOT_TENANT) && /^\s+organizationId\s/m.test(body),
  }));
}
