import { roundMoney } from "@/lib/money";

/**
 * Saldo derivato di un conto: initialBalance + entrate − uscite.
 * I movimenti soft-deleted NON vanno inclusi in `incoming`/`outgoing`.
 */
export function accountBalance(
  initialBalance: number,
  incoming: number,
  outgoing: number,
): number {
  return roundMoney(initialBalance + incoming - outgoing);
}
