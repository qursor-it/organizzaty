import { sendMail, type MailMessage } from "./mailer.service";

/**
 * Coda in memoria per le email "di corredo" (archivio pronto, avvisi di fine prova): chi le
 * produce non aspetta l'SMTP, che puo' impiegare fino a 15 secondi a email. Gli invii partono
 * uno alla volta, in ordine. Se un invio scade (`ETIMEDOUT`) quelli ancora in coda nello stesso
 * giro si saltano e si loggano: con l'SMTP spento il lavoro non cresce con il numero di aziende.
 * Ogni perdita e' accettabile: l'avviso in-app c'e' sempre, e `sendMail` non lancia mai.
 */
let tail: Promise<void> = Promise.resolve();
let pending = 0;
let timedOut = false;

export function enqueueMail(message: MailMessage): void {
  pending += 1;
  tail = tail.then(async () => {
    try {
      if (timedOut) {
        console.warn("[mail] invio saltato: l'SMTP non risponde", JSON.stringify({ kind: message.kind }));
        return;
      }
      const result = await sendMail(message);
      if (result.status === "failed" && result.reason === "ETIMEDOUT") timedOut = true;
    } catch (error) {
      // sendMail non lancia; questo e' solo per non rompere la catena.
      console.error("[mail] errore inatteso in coda", error instanceof Error ? error.name : "errore");
    } finally {
      pending -= 1;
      if (pending === 0) timedOut = false;
    }
  });
}

/** Aspetta che la coda si svuoti: lo usano le prove, e un'eventuale chiusura ordinata. */
export function flushMailQueue(): Promise<void> {
  return tail;
}
