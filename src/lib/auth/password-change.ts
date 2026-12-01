/**
 * La sessione (o il ticket) e' nata prima dell'ultimo cambio di password? `startedAt` e'
 * l'istante del login in millisecondi. Senza cambio di password niente e' scaduto; con un
 * cambio e senza istante di login (sessione molto vecchia) non vale: fallisce chiuso.
 */
export function isStaleAfterPasswordChange(passwordChangedAt: Date | null, startedAt: number | undefined): boolean {
  if (!passwordChangedAt) return false;
  if (startedAt === undefined || !Number.isFinite(startedAt)) return true;
  return passwordChangedAt.getTime() > startedAt;
}
