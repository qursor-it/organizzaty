/** Indirizzo pubblico a cui scrivere finche' le registrazioni sono chiuse (HUB_CONTACT_EMAIL); `null` se non impostato. */
export function contactEmail(): string | null {
  return process.env.HUB_CONTACT_EMAIL?.trim() || null;
}
