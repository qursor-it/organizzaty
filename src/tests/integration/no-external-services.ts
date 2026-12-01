/**
 * Setup degli integration test: dopo dotenv (config) toglie dall'ambiente le chiavi dei servizi esterni
 * (nomi da .env.example), cosi' un test non scrive mai sul bucket vero, e non manda posta.
 * Senza S3_* lo storage di rete lancia StorageUnavailableError e la posta non e' configurata: un test che ne ha
 * bisogno li crea esplicitamente (storage locale su cartella temporanea, stub SMTP, mock).
 */
const EXTERNAL = [/^S3_/, /^BACKUP_/, /^SMTP_/, /^MAIL_FROM/];

for (const name of Object.keys(process.env)) {
  if (EXTERNAL.some((re) => re.test(name))) delete process.env[name];
}

// La suite di integrazione prova il servizio ospitato di Qursor; un test del self-hosted lo spegne esplicitamente.
process.env.ORGANIZZATY_HOSTED ??= "true";
