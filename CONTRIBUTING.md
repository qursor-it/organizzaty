# Contribuire a Organizzaty

> 🇬🇧 **English speakers:** contributions are welcome in English too. Open an issue or a pull request in English and we will reply in English. The project docs are in Italian.

Grazie per voler dare una mano. Questa guida spiega come segnalare un problema, proporre un'idea e portare una modifica fino al merge.

Partecipando al progetto accetti il [Codice di condotta](CODE_OF_CONDUCT.md).

## Segnalare un problema o proporre un'idea

- **Bug:** apri una [issue](https://github.com/qursor-it/organizzaty/issues/new/choose) con il modello *Segnalazione di bug*. Indica la versione, come hai installato Organizzaty e i passi per riprodurre il problema.
- **Nuove funzionalità:** usa il modello *Proposta di funzionalità*. Racconta il problema che vuoi risolvere prima della soluzione che hai in mente.
- **Vulnerabilità di sicurezza:** non aprire una issue pubblica. Segui le istruzioni in [SECURITY.md](SECURITY.md).

Prima di aprire una issue, cerca tra quelle esistenti: magari qualcuno l'ha già segnalata.

## Preparare l'ambiente

Ti servono **Node 22**, **pnpm** (la versione è fissata in `package.json`) e **PostgreSQL 16**.

```bash
git clone https://github.com/qursor-it/organizzaty.git
cd organizzaty
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env   # compila database e segreti di sviluppo
pnpm db:deploy
pnpm dev
```

La [guida ai test](docs/TESTING.md) spiega come preparare il database con i ruoli dedicati, Playwright e lo smoke test self-hosted.

## Proporre una modifica

1. **Parlane prima** se la modifica è grande: apri una issue e aspetta un riscontro, così non lavori su qualcosa che non verrà accettato.
2. **Crea un ramo** a partire da `main`.
3. **Fai la modifica più piccola che risolve il problema.** Una pull request per argomento.
4. **Aggiungi o aggiorna i test** per il comportamento che cambi.
5. **Verifica in locale** almeno:

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```

   Se tocchi database, permessi o migration, esegui anche `pnpm test:db-roles` e `pnpm test:integration`.
6. **Apri la pull request** verso `main` e compila il modello. La CI esegue i controlli Docker e l'integrazione PostgreSQL.

### Messaggi di commit

Scrivi in italiano, all'imperativo, con una frase che dica cosa fa il commit:

```
Rendi ripetibili i test della release self-hosted
Includi i moduli disattivati nella classificazione degli archivi
```

### Migration del database

- Crea le migration con `pnpm db:migrate`; non modificare quelle già pubblicate.
- Le tabelle nuove devono rispettare la Row-Level Security: `pnpm db:rls-migration` genera la migration corrispondente.
- Pensa a chi aggiorna un'installazione self-hosted: la migration deve funzionare su dati esistenti.

### Interfaccia e testi

L'interfaccia è in italiano. Scrivi testi brevi e chiari, rivolti all'utente con il *tu*. Se cambi una schermata, allega uno screenshot alla pull request.

## Licenza dei contributi

Organizzaty è distribuito sotto [AGPL-3.0-only](LICENSE). Inviando un contributo accetti che venga distribuito con la stessa licenza e confermi di avere il diritto di farlo.
