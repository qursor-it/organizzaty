import { z } from "zod";

/**
 * L'email canonica di un account: spazi tolti e tutto minuscolo. E' l'unica forma con cui
 * `User.email` e `Invitation.email` si salvano, si cercano e si confrontano (migration
 * `20261010090200_lowercase_emails`: il database rifiuta il resto con un CHECK). La ricerca e'
 * quindi un `equals` esatto sull'input normalizzato: niente `mode: "insensitive"`, che su
 * PostgreSQL diventa `ILIKE` e tratta `_` e `%` come caratteri jolly.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Campo email di uno schema Zod che salva, cerca o confronta un `User.email` o un
 * `Invitation.email`: normalizza prima di validare, cosi' l'output e' gia' canonico.
 */
export function emailField(message = "Email non valida") {
  return z.string().transform(normalizeEmail).pipe(z.string().email(message).max(254));
}
