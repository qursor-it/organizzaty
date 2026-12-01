# Sicurezza

> 🇬🇧 **English speakers:** please report vulnerabilities privately through GitHub's **Report a vulnerability** button (Security tab). Do not open public issues. Reports in English are welcome.

Organizzaty gestisce dati di clienti, fatture e caselle email. Prendiamo sul serio ogni segnalazione.

## Come segnalare una vulnerabilità

**Non aprire una issue pubblica.** Usa la segnalazione privata di GitHub:

1. Vai alla scheda [**Security**](https://github.com/qursor-it/organizzaty/security) del repository.
2. Premi **Report a vulnerability**.
3. Descrivi il problema, la versione o il commit interessato, i passi per riprodurlo e l'impatto che ti aspetti.

Solo i maintainer vedono la segnalazione.

## Cosa succede dopo

- Confermiamo di aver ricevuto la segnalazione entro **5 giorni lavorativi**.
- Ti aggiorniamo mentre verifichiamo e correggiamo il problema.
- Pubblichiamo la correzione e un avviso di sicurezza. Se vuoi, ti citiamo nei ringraziamenti.

Ti chiediamo di non divulgare la vulnerabilità finché non è disponibile una correzione.

## Versioni supportate

Le correzioni di sicurezza escono sull'ultima versione del ramo `main`. Tieni aggiornata la tua installazione seguendo la [guida agli aggiornamenti](docs/SELF_HOSTING.md#aggiornamenti).

## Cosa rientra

Rientrano le vulnerabilità nel codice di questo repository, per esempio accesso ai dati di un'altra azienda, scavalcamento dell'autenticazione o dei permessi, iniezioni, XSS, CSRF e falle nei servizi PDF e di collaborazione.

Non rientrano:

- installazioni configurate in modo diverso dalla [guida al self-hosting](docs/SELF_HOSTING.md), per esempio porte interne esposte su internet o segreti deboli;
- attacchi che richiedono accesso fisico o un account amministratore del server;
- vulnerabilità in dipendenze di terze parti senza un impatto dimostrabile su Organizzaty (segnalale al progetto di origine);
- negazione del servizio tramite volumi di traffico.

Non eseguire test su installazioni che non sono tue.
