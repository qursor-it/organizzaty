import { Badge } from "@/components/ui/badge";
import { TONE_CLASS, type Tone } from "@/lib/status-badge";
import { cn } from "@/lib/utils";

/**
 * Stato del link di una condivisione: derivazione e badge, in un modulo a parte
 * perché li usano sia la console (`/dashboard/condivisioni`, client component)
 * sia la card della scheda cliente (server component). Niente `"use client"`:
 * qui dentro non c'è stato, solo classi e parole.
 */

/** Stato del link, derivato da `revokedAt`/`expiresAt` (vedi `shareState`). */
export type ShareState = "active" | "expired" | "revoked";

/**
 * Stato del link per il badge delle liste. La REVOCA VINCE sulla scadenza: è
 * un gesto esplicito ("ho chiuso questo link"), mentre lo scadere è un fatto
 * del calendario — ed è lo stesso ordine con cui il service risponde alla
 * pagina pubblica (`getPublicShare`), così la console e chi apre il link non
 * raccontano due storie diverse.
 */
export function shareState(share: {
  revokedAt: Date | null;
  expiresAt: Date | null;
}): ShareState {
  if (share.revokedAt) return "revoked";
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) return "expired";
  return "active";
}

/**
 * Colori e parole dello stato. Non è un enum di Prisma — è derivato — quindi
 * non sta in `status-badge`: da lì arrivano però i colori, che restano l'unica
 * fonte per i toni dei badge del gestionale.
 */
const STATE_BADGE: Record<ShareState, { label: string; tone: Tone }> = {
  active: { label: "Attiva", tone: "success" },
  expired: { label: "Scaduta", tone: "warning" },
  revoked: { label: "Revocata", tone: "danger" },
};

export function ShareStateBadge({
  state,
  className,
}: {
  state: ShareState;
  className?: string;
}) {
  const { label, tone } = STATE_BADGE[state];
  return (
    <Badge className={cn("border-transparent", TONE_CLASS[tone], className)}>
      {label}
    </Badge>
  );
}
