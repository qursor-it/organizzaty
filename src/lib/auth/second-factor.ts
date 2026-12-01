/**
 * Cosa deve ancora fare, dopo la password, chi sta entrando:
 * - `verify`: ha un TOTP confermato, deve dare il codice;
 * - `enroll`: e' un amministratore della piattaforma senza TOTP, deve attivarlo;
 * - null: niente secondo passo (tutti gli altri).
 */
export async function requiredSecondFactor(userId: string): Promise<"verify" | "enroll" | null> {
  const { hasConfirmedTotp } = await import("@/modules/totp/totp.service");
  if (await hasConfirmedTotp(userId)) return "verify";
  const { isPlatformAdmin } = await import("@/lib/platform/platform-admin");
  if (await isPlatformAdmin(userId)) return "enroll";
  return null;
}
