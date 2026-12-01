# Installare Organizzaty da soli

Questa guida porta in piedi Organizzaty su un server tuo, con un solo file Compose e nessun servizio esterno: database, editor in tempo reale, generatore di PDF e app girano tutti in container, e i file caricati stanno su disco.

## Requisiti

- Docker con Compose v2 (`docker compose version` deve rispondere).
- Almeno 2 GB di RAM liberi durante la build: la compilazione di Next.js e' la parte pesante. A build finita ne basta molto meno.
- Per l'uso sullo stesso computer basta `http://localhost:3000`. Per l'accesso remoto usa un dominio con HTTPS e un reverse proxy.

## Configurazione

```bash
cp .env.selfhost.example .env
```

Apri `.env` e compila:

- `APP_URL`: l'indirizzo con cui gli utenti aprono l'app, con `https://` se hai un reverse proxy (per esempio `https://organizzaty.example.com`). I link delle email e i controlli di origine lo usano.
- `POSTGRES_PASSWORD`, `AUTH_SECRET`, `PDF_INTERNAL_SECRET`, `EMAIL_ENCRYPTION_KEY` e `HUB_SETUP_TOKEN`: genera un valore distinto per ogni variabile. `HUB_SETUP_TOKEN` è il codice che sblocca il primo avvio. Compose lo richiede anche agli avvii successivi.

```bash
openssl rand -hex 32      # POSTGRES_PASSWORD, AUTH_SECRET, PDF_INTERNAL_SECRET
openssl rand -base64 32   # EMAIL_ENCRYPTION_KEY
openssl rand -hex 16      # HUB_SETUP_TOKEN
```

Conserva `AUTH_SECRET` ed `EMAIL_ENCRYPTION_KEY` in un posto sicuro: se li perdi o li cambi, le sessioni, le credenziali delle caselle email e i codici a due passaggi gia' salvati non si leggono piu'.

La posta in uscita (`SMTP_*`) e `CRON_SECRET` sono facoltativi. Senza `SMTP_HOST` le email di sistema, come inviti e recupero password, finiscono solo nel log.

## Avvio

```bash
docker compose -f docker-compose.selfhost.yml up -d --build
```

Parte in ordine `postgres`, poi `migrate` (applica le migration e crea i ruoli del database, poi esce), poi `collab`, `pdf`, `app` e `cron`. La prima build richiede qualche minuto. Per seguire i log:

```bash
docker compose -f docker-compose.selfhost.yml logs -f app
```

L'app ascolta su `127.0.0.1:3000` e il servizio di editing su `127.0.0.1:4366`: le due porte sono pubblicate solo in locale, quindi dall'esterno non si raggiunge niente finche' non metti davanti un reverse proxy.

## Reverse proxy con https

Imposta `APP_URL` all'indirizzo HTTPS e lascia vuote `NEXT_PUBLIC_COLLAB_WS_URL` e `COLLAB_WS_ORIGIN` nel file `.env`. Poi ricostruisci l'immagine con il comando di avvio. Il browser userà `/collab` sullo stesso dominio dell'app.

Serve un proxy sull'host che:

- termini https;
- mandi `/collab` al servizio di editing come WebSocket;
- mandi tutto il resto all'app.

Esempio con Caddy installato sull'host (`/etc/caddy/Caddyfile`). Caddy ottiene da solo il certificato e gestisce i WebSocket senza altre righe:

```caddyfile
organizzaty.example.com {
    handle /collab* {
        reverse_proxy 127.0.0.1:4366
    }
    respond /api/internal/* 404
    handle {
        reverse_proxy 127.0.0.1:3000
    }
}
```

Poi `sudo systemctl reload caddy`. Il dominio deve gia' puntare al server e le porte 80 e 443 devono essere aperte.

Con nginx inoltra `/collab` a `127.0.0.1:4366` con HTTP/1.1 e gli header `Upgrade` e `Connection` per WebSocket. Qualunque proxy usi, blocca l'accesso esterno a `/api/internal/`.

## Primo avvio

Apri `http://localhost:3000/configura`, oppure `/configura` sul dominio impostato in `APP_URL`. Inserisci `HUB_SETUP_TOKEN` e compila il modulo. Il primo account diventa il proprietario dell'azienda e l'amministratore dell'installazione, con accesso al pannello `/piattaforma`. Dopo la creazione dell'account la pagina di configurazione si chiude.

Al primo accesso l'amministratore deve configurare il secondo fattore (TOTP). Scansiona il QR con un'app di autenticazione, conferma con un codice e salva i codici di recupero fuori dal telefono. Se perdi sia il secondo fattore sia i codici di recupero, l'operatore dell'installazione può azzerare il TOTP dal container `migrate`:

```bash
docker compose -f docker-compose.selfhost.yml run --rm -e HUB_PLATFORM_ADMIN_CONFIRM=true migrate \
  node scripts/platform-admin.mjs reset-totp admin@example.com
```

## Aggiornamenti

```bash
git pull
docker compose -f docker-compose.selfhost.yml up -d --build
```

Le migration partono da sole: il servizio `migrate` le applica a ogni avvio, prima che l'app riparta. Fai un backup prima di aggiornare (sotto).

## Backup

Servono due cose: il database e i file caricati.

Database, in un file `.sql` compresso (il formato personalizzato di `pg_dump` si ripristina con `pg_restore`):

```bash
docker compose -f docker-compose.selfhost.yml exec -T postgres \
  pg_dump -U organizzaty -d organizzaty -Fc > organizzaty-$(date +%F).dump
```

File caricati, dal volume `organizzaty_files` in un archivio nella cartella corrente:

```bash
docker run --rm -v organizzaty_files:/data:ro -v "$(pwd)":/backup alpine \
  tar czf /backup/organizzaty-files-$(date +%F).tar.gz -C /data .
```

Ripristino, su un'installazione appena creata e ferma (`docker compose -f docker-compose.selfhost.yml stop app collab cron`), poi:

```bash
docker compose -f docker-compose.selfhost.yml exec -T postgres \
  pg_restore -U organizzaty -d organizzaty --clean --if-exists < organizzaty-AAAA-MM-GG.dump

docker run --rm -v organizzaty_files:/data -v "$(pwd)":/backup alpine \
  tar xzf /backup/organizzaty-files-AAAA-MM-GG.tar.gz -C /data
```

Poi `docker compose -f docker-compose.selfhost.yml up -d`. Copia i backup fuori dal server: il volume e il suo backup sullo stesso disco non proteggono da un guasto del disco.

Dalle Impostazioni, il proprietario dell'azienda puo' anche scaricare un archivio completo dell'azienda (esportazione), utile per spostarla su un'altra installazione.

## Cosa manca rispetto all'hosting

L'installazione propria e' la stessa app, senza le parti che servono solo a chi offre il servizio:

- **File solo su disco.** I caricamenti stanno nel volume `organizzaty_files`; non c'e' S3 e non esiste una migrazione tra storage S3 e disco.
- **Nessun backup automatico.** I comandi qui sopra vanno messi in un tuo `crontab` o nello strumento che usi per i backup.
- **Giro periodico ridotto.** Il servizio `cron` gira ogni 15 minuti e sincronizza le caselle email, fa scadere le esportazioni e le importazioni. I passi dell'hosting sono saltati: avvisi di fine prova, blocco delle aziende e cancellazione programmata delle aziende. Per fermarlo: `docker compose -f docker-compose.selfhost.yml stop cron`.
- **Nessun limite di fascia ne' abbonamento.** Spazio, utenti e budget AI non hanno tetti, e non ci sono fatturazione ne' accesso del supporto di Qursor.
- **Nessun marchio Qursor.** Le funzioni e i valori dell'hosting di Qursor restano spenti.

## Cambiare dominio

La Content-Security-Policy e `SERVER_ACTIONS_ALLOWED_ORIGINS` sono fissate alla build, non all'avvio. Se cambi dominio non basta modificare `APP_URL` e riavviare: aggiorna `APP_URL` in `.env` e ricostruisci.

```bash
docker compose -f docker-compose.selfhost.yml up -d --build
```

Aggiorna anche il dominio nel reverse proxy.
