export type AccessState = "trial" | "active" | "locked" | "suspended" | "deleting";
type StoredStatus = "trial" | "active" | "suspended" | "deleting";

/**
 * Stato di accesso di un'azienda, calcolato dalle date: `locked` non e' in colonna,
 * nasce dalla scadenza della prova o del periodo pagato. `lockedSince` e' la data
 * che ha causato il blocco. Il confine e' scaduto: una data uguale a `now` blocca.
 */
export function computeAccessState(
  sub: { status: StoredStatus; trialEndsAt: Date | null; currentPeriodEndsAt: Date | null },
  now: Date = new Date(),
): { state: AccessState; lockedSince: Date | null } {
  if (sub.status === "deleting" || sub.status === "suspended") return { state: sub.status, lockedSince: null };
  if (sub.status === "trial") {
    if (sub.trialEndsAt && sub.trialEndsAt.getTime() > now.getTime()) return { state: "trial", lockedSince: null };
    return { state: "locked", lockedSince: sub.trialEndsAt ?? now };
  }
  if (sub.currentPeriodEndsAt && sub.currentPeriodEndsAt.getTime() <= now.getTime()) {
    return { state: "locked", lockedSince: sub.currentPeriodEndsAt };
  }
  return { state: "active", lockedSince: null };
}
