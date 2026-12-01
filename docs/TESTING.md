# Test di Organizzaty

Usa Node 22 e il pnpm indicato in `package.json`. Installa le dipendenze con `corepack enable` e `pnpm install --frozen-lockfile`.

`pnpm test:all` esegue lint, typecheck e tutte le suite. Prepara prima PostgreSQL, Chromium e Docker come indicato sotto.

## Unitari

`pnpm test` esegue i test unitari e dei componenti. `docker build --target checks .` esegue lint, typecheck e test unitari. Il risultato del target dipende dall'esecuzione di tutti e tre i controlli.

## Integrazione PostgreSQL

Usa un database PostgreSQL 16 dedicato e usa credenziali di prova. I test modificano il database. Il client PostgreSQL (`pg_dump`, `pg_restore`, `psql`) deve essere nel `PATH` o nella cartella indicata da `PG_BIN_DIR`.

1. Imposta `DATABASE_URL` all'URL del proprietario del database di prova. Usa un'istanza dedicata, dove questo utente possa creare i database temporanei usati dalle prove di importazione.
2. Esegui `pnpm db:deploy`. Imposta `HUB_APP_PASSWORD`, `HUB_PLATFORM_PASSWORD` e `HUB_EXPORT_PASSWORD` per i ruoli di prova, poi esegui `pnpm db:provision-roles`.
3. Imposta `DATABASE_URL_APP`, `DATABASE_URL_PLATFORM` e `DATABASE_URL_EXPORT` allo stesso database, rispettivamente con i ruoli `hub_app`, `hub_platform` e `hub_export`. Imposta `APP_URL=http://localhost:3000`, un `AUTH_SECRET` di prova e `EMAIL_ENCRYPTION_KEY` con 32 byte in base64.
4. Esegui `pnpm test:db-roles` e `pnpm test:integration`. In CI Vitest verifica tutti e quattro gli URL e i ruoli prima di eseguire i test. Fuori da CI alcuni casi sui ruoli sono saltati se mancano gli URL dedicati.

## E2E

Su GitHub Actions, pull request e push a `main` eseguono i controlli Docker e l'integrazione PostgreSQL. Per aggiungere Playwright o lo smoke self-hosted, avvia manualmente il workflow **Test** e seleziona l'opzione corrispondente. L'avvio manuale è disponibile dopo che il workflow arriva sul ramo predefinito.

Esegui `pnpm exec playwright install chromium` e poi `pnpm test:e2e` con il database di prova preparato sopra. Playwright avvia l'app, due istanze per gli scenari email e registrazione, i servizi PDF e collaborazione e lo stub S3. In CI le porte devono essere libere. `E2E_EXTERNAL_SERVER=true` serve quando tutti i servizi previsti sono già avviati e configurati dall'operatore.

Esegui `pnpm test:selfhost` per provare Docker Compose da zero. Il test usa un progetto Docker e volumi dedicati, effettua il primo accesso con TOTP, carica e scarica un allegato e verifica PDF e cron. Rimuove i servizi e i volumi di prova alla fine. Le porte predefinite sono 13000 e 14366 e si possono cambiare con `SMOKE_APP_PORT` e `SMOKE_COLLAB_PORT`. Per usare un browser già installato, imposta `PLAYWRIGHT_CHROMIUM_PATH`.
