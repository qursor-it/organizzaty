import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { platformRepository, type PlatformRepository } from "@/modules/platform/platform.repository";

export { isPlatformAdmin } from "./platform-admin";

declare const brand: unique symbol;

/** Chi ha superato `requirePlatformAdmin`: l'unico modo di avere un valore di questo tipo. */
export type PlatformAdminActor = { id: string; email: string; name: string; [brand]: true };

/** Durata massima della sessione del pannello, dal login. */
export const PLATFORM_SESSION_MAX_HOURS = 12;

/**
 * Le condizioni del cancello del pannello, senza `notFound`: null se una manca. Le usano
 * `requirePlatformAdmin` e il controllo a ogni richiesta della sessione di supporto.
 * Legge `auth()` (la sessione NextAuth), mai `getCurrentUser`: un Bearer o un token MCP non
 * arrivano qui. Il claim `mfa` lo scrive il login in due passi.
 */
export async function checkPlatformAdmin(): Promise<PlatformAdminActor | null> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || user.mfa !== true) return null;
  const loginAt = user.issuedAt;
  if (typeof loginAt !== "number" || !Number.isFinite(loginAt)) return null;
  if (Date.now() - loginAt > PLATFORM_SESSION_MAX_HOURS * 3_600_000) return null;

  const state = await platformRepository.findAdminState(user.id);
  if (!state || !state.isActive || state.deletedAt) return null;
  if (isStaleAfterPasswordChange(state.passwordChangedAt, loginAt)) return null;
  // TOTP rifatto dopo il login: le sessioni precedenti non valgono piu'.
  if (!state.totpConfirmedAt || state.totpConfirmedAt.getTime() > loginAt) return null;

  return { id: state.id, email: state.email, name: state.name } as PlatformAdminActor;
}

/**
 * Cancello del pannello `/piattaforma`: tutte le condizioni si controllano sul database a ogni
 * chiamata e, se una manca, risponde 404 (ne' 401 ne' 403: la rotta non deve rivelarsi).
 */
export async function requirePlatformAdmin(): Promise<PlatformAdminActor> {
  const admin = await checkPlatformAdmin();
  if (!admin) notFound();
  return admin;
}

/** Esegue `fn` con il repository dei metadati; richiede un amministratore gia' verificato. */
export async function asPlatform<T>(
  admin: PlatformAdminActor,
  fn: (repo: PlatformRepository) => Promise<T>,
): Promise<T> {
  if (!admin?.id) throw new Error("asPlatform richiede un amministratore verificato");
  return fn(platformRepository);
}
