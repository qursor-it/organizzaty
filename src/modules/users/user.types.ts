import type { z } from "zod";
import type {
  DashboardView,
  ModuleAccessLevel,
  Role,
  TaxRegime,
  Theme,
} from "@/generated/prisma/client";
import type { ModuleKey } from "@/lib/permissions";
import type {
  changeRoleSchema,
  createUserWithPasswordSchema,
  loginSchema,
  setActiveSchema,
  updateModuleAccessSchema,
  updateProfileSchema,
  updateUserSchema,
} from "./user.schema";

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateUserWithPasswordInput = z.infer<typeof createUserWithPasswordSchema>;
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;
export type SetActiveInput = z.infer<typeof setActiveSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UpdateModuleAccessInput = z.infer<typeof updateModuleAccessSchema>;

/** Livello di accesso per ciascun modulo, come mostrato/modificato nella UI. */
export type UserModuleAccessMap = { module: ModuleKey; level: ModuleAccessLevel }[];

/** Campi comuni dell'utente esposto alla UI (niente passwordHash). */
export interface UserIdentity {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
}

/** Utente autenticato: porta anche l'azienda della sua membership, che finisce nel JWT. */
export interface AuthenticatedUser extends UserIdentity {
  organizationId: string;
}

/** Riga della lista utenti. */
export interface UserListItem extends UserIdentity {
  createdAt: Date;
  /** ID Discord (per il tag nelle notifiche), da UserProfile. */
  discordUserId: string | null;
  /** Email Google Calendar (per invitare come guest), da UserProfile. */
  googleCalendarEmail: string | null;
}

/** Dati del profilo fiscale/professionale (rate come number). */
export interface UserProfileData {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  vatNumber: string | null;
  taxCode: string | null;
  taxRegime: TaxRegime;
  contributoPrevidenzialeRate: number;
  invoicePrefix: string | null;
  invoiceCurrentYear: number | null;
  invoiceNextSequence: number;
  defaultMoneyAccountId: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  pec: string | null;
  sdi: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  postalCode: string | null;
  province: string | null;
  country: string | null;
  iban: string | null;
  bankName: string | null;
  logoUrl: string | null;
  signatureUrl: string | null;
  signatureStorageKey: string | null;
  signatureMimeType: string | null;
  discordUserId: string | null;
  googleCalendarEmail: string | null;
  preferredTheme: Theme | null;
  /** Dashboard che si apre da /dashboard: numeri o task. */
  defaultDashboard: DashboardView;
}

/** Nome + ID Discord di un utente, per costruire i tag nelle notifiche. */
export interface UserNotificationProfile {
  id: string;
  name: string;
  discordUserId: string | null;
}

/** Opzione utente per il dropdown "Interessati" nel dialog evento. */
export interface UserCalendarOption {
  id: string;
  name: string;
  googleCalendarEmail: string | null;
}
