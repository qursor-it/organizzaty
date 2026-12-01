-- Email canonica in minuscolo (fase B4, giro di correzione I1): User.email e Invitation.email si
-- salvano, si cercano e si confrontano solo in forma canonica (spazi tolti, minuscolo), vedi
-- `normalizeEmail` in src/lib/email.ts. La migration porta i dati esistenti alla stessa forma e poi
-- fa rispettare la regola al database con un CHECK.
--
-- Prima di toccare qualcosa controlla che nessun account si fonda con un altro: due utenti la cui
-- email differisce solo per le maiuscole (o per gli spazi), o due inviti pending della stessa
-- azienda con email scritte in modo diverso, sono persone che il codice vecchio trattava come
-- distinte. Unirli non e' una decisione da prendere in una migration: in quel caso fallisce con un
-- messaggio che dice quali email sono, e non cambia niente (Prisma e il runner del desktop
-- eseguono lo script in una transazione, il desktop in piu' ripristina il backup).
-- Se la migration non e' girata da un ruolo che salta la RLS (superutente o BYPASSRLS, come gli altri
-- backfill dopo la RLS) fallisce invece di non vedere le righe d'azienda.
SET LOCAL row_security = off;

DO $$
DECLARE
  utenti text;
  inviti text;
BEGIN
  SELECT string_agg(gruppo.elenco, '; ' ORDER BY gruppo.elenco)
    INTO utenti
    FROM (
      SELECT string_agg('"' || "email" || '"', ', ' ORDER BY "email") AS elenco
        FROM "User"
       GROUP BY lower(btrim("email"))
      HAVING count(*) > 1
    ) AS gruppo;

  IF utenti IS NOT NULL THEN
    RAISE EXCEPTION 'lowercase_emails: ci sono utenti con la stessa email che differisce solo per maiuscole o spazi: %. Unisci o elimina gli account doppi e rilancia la migration.', utenti;
  END IF;

  SELECT string_agg(gruppo.elenco, '; ' ORDER BY gruppo.elenco)
    INTO inviti
    FROM (
      SELECT '"' || "organizationId" || '": ' || string_agg(DISTINCT '"' || "email" || '"', ', ') AS elenco
        FROM "Invitation"
       WHERE "status" = 'pending'
       GROUP BY "organizationId", lower(btrim("email"))
      HAVING count(DISTINCT "email") > 1
    ) AS gruppo;

  IF inviti IS NOT NULL THEN
    RAISE EXCEPTION 'lowercase_emails: ci sono inviti pending della stessa azienda con la stessa email scritta in modo diverso (azienda: email): %. Revoca quelli di troppo e rilancia la migration.', inviti;
  END IF;
END
$$;

UPDATE "User" SET "email" = lower(btrim("email")) WHERE "email" <> lower(btrim("email"));

UPDATE "Invitation" SET "email" = lower(btrim("email")) WHERE "email" <> lower(btrim("email"));

-- Chi scrive un'email non normalizzata (uno script, un test, una futura funzione che dimentica
-- normalizeEmail) viene fermato qui, non scopre il guaio al primo login.
ALTER TABLE "User" ADD CONSTRAINT "User_email_lowercase_check" CHECK ("email" = lower(btrim("email")));

ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_email_lowercase_check" CHECK ("email" = lower(btrim("email")));
