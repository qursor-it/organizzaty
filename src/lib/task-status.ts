import { dayKeyInTz } from "./datetime";

/**
 * Stati in cui un task è concluso: non è più lavoro in carico a qualcuno.
 *
 * `archived` non è l'archivio della board (quello è la colonna `archivedAt`,
 * che non tocca lo status): è lo status scritto dal soft delete, cioè il
 * cestino. Sta in elenco perché le query lo escludono insieme agli altri due,
 * non perché possa comparire in una lista.
 *
 * Unica fonte di verità perché la stessa definizione serve alle query (task
 * aperti della dashboard, contatore sulla scheda cliente) e alla UI (titolo
 * barrato, pastiglia "in ritardo"): se le due divergono l'app si contraddice,
 * e mostra come in ritardo un task che sulla board sta nella colonna "Fatto".
 */
export const CLOSED_TASK_STATUSES = ["done", "cancelled", "archived"] as const;

const CLOSED = new Set<string>(CLOSED_TASK_STATUSES);

/** True se il task è fatto, annullato o nel cestino. */
export function isTaskClosed(status: string): boolean {
  return CLOSED.has(status);
}

/**
 * Un task è in ritardo se la scadenza è in un giorno già passato **e** il
 * lavoro è ancora aperto: la scadenza di un task già fatto è una data passata,
 * non un ritardo.
 *
 * Il confronto avviene sulla chiave-giorno in fuso Roma, non sulla mezzanotte
 * locale: quest'ultima è UTC sul server e Rome nel browser, quindi nelle ore
 * piccole i due render non erano d'accordo (mismatch di idratazione). Per la
 * stessa ragione la giornata di scadenza non è mai in ritardo: si è in ritardo
 * dal giorno dopo.
 */
export function isTaskOverdue(
  task: { status: string; dueDate: string | Date | null },
  now: Date = new Date(),
): boolean {
  if (!task.dueDate || isTaskClosed(task.status)) return false;
  return dayKeyInTz(new Date(task.dueDate)) < dayKeyInTz(now);
}
