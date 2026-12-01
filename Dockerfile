# syntax=docker/dockerfile:1

ARG NODE_VERSION=22.23.4-alpine

FROM node:${NODE_VERSION} AS base

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache libc6-compat openssl

# `corepack prepare` scarica e installa il pnpm pinnato in package.json GIÀ
# in fase di build: senza, ogni container che invoca `pnpm` a runtime (es.
# migrate, che parte a ogni deploy) rifarebbe il download dal registry npm —
# un punto di rottura muto se la rete del container non lo raggiunge in quel
# momento. (apk sta in un layer separato sopra: resta in cache anche quando
# package.json cambia.)
COPY package.json ./package.json
RUN corepack enable \
  && corepack prepare --activate

FROM base AS deps

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./

# Store pnpm su cache mount BuildKit: persiste i pacchetti scaricati tra le build,
# così quando cambiano le dipendenze (unico caso in cui questo layer si ricostruisce,
# altrimenti è già cache-hit) l'install riusa lo store invece di riscaricare tutto.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store

# Base comune per Quality Gate e build: dipendenze + sorgente + client Prisma
# generato. Sia `checks` sia `builder` la estendono, così install e prisma
# generate avvengono UNA sola volta (layer cachati), condivisi tra il controllo
# qualità (Jenkins) e la build delle immagini.
FROM base AS builder-base

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN pnpm prisma generate

# L'install in deps usa --ignore-scripts: il postinstall che copia CSS+font in
# public/ non gira mai. Va rieseguito qui, altrimenti in produzione
# /excalidraw.css fa 404 (canvas senza stili) e il documento preventivo perde il
# suo font (anteprima e PDF ripiegano su un font di sistema).
RUN node scripts/copy-excalidraw-fonts.mjs && node scripts/copy-doc-fonts.mjs

# Quality Gate DENTRO l'immagine (usato dal Jenkinsfile con
# `docker build --target checks`): lint + typecheck sempre, test condizionali via
# build-arg RUN_TESTS (impostato in base al marker [TEST] nel messaggio di commit).
# Riusa i layer di builder-base → nessun install separato. La ARG RUN_TESTS sta
# DOPO lint/typecheck così cambiare solo il flag dei test non li invalida.
# Ogni stage produce un marker che `checks` copia, così `docker build --target
# checks` li richiede tutti e fallisce se uno solo fallisce. Ordine pensato per
# la MEMORIA: tsc (il più pesante, 3 GB) gira da solo e per primo; solo dopo
# partono in parallelo lint e test, entrambi con heap e worker limitati. Cache
# mount: lint riusa la cache ESLint di Next, tsc il .tsbuildinfo incrementale →
# le modifiche piccole non ricontrollano tutto.
FROM builder-base AS typecheck
# tsc supera i 2 GB del heap predefinito di Node nel build; 3 GB bastano con margine senza togliere troppa memoria ai container in servizio sullo stesso server
RUN --mount=type=cache,id=tsc-cache,target=/tsc-cache \
    NODE_OPTIONS=--max-old-space-size=3072 pnpm typecheck --tsBuildInfoFile /tsc-cache/tsc.tsbuildinfo \
    && touch /typecheck.ok

FROM builder-base AS lint
COPY --from=typecheck /typecheck.ok /typecheck.ok
RUN --mount=type=cache,id=lint-cache,target=/app/.next/cache \
    NODE_OPTIONS=--max-old-space-size=1536 pnpm lint && touch /lint.ok

# Test condizionali via build-arg RUN_TESTS (marker [TEST] nel commit). La ARG
# sta qui: cambiare solo il flag non invalida lint e typecheck.
FROM builder-base AS tests
COPY --from=typecheck /typecheck.ok /typecheck.ok
ARG RUN_TESTS=false
RUN if [ "$RUN_TESTS" = "true" ]; then \
      NODE_OPTIONS=--max-old-space-size=1536 pnpm test --maxWorkers=2 --reporter=verbose; \
    else \
      echo "Test saltati (nessun [TEST] nel messaggio di commit)."; \
    fi \
    && touch /tests.ok

FROM base AS checks
COPY --from=lint /lint.ok /checks/
COPY --from=typecheck /typecheck.ok /checks/
COPY --from=tests /tests.ok /checks/

# Build Next dell'app. Estende builder-base (deps + sorgente + prisma già cachati).
FROM builder-base AS builder

# NEXT_PUBLIC_* e COLLAB_WS_ORIGIN sono inlinate da Next a BUILD time
# (NEXT_PUBLIC_* nel bundle, COLLAB_WS_ORIGIN nella CSP via next.config headers()
# serializzato nel routes-manifest), quindi build-arg qui e non runtime. Vuoto =
# same-origin wss://<host>/collab dietro nginx (vedi docs/collab-deploy.md); in
# dev/locale es. ws://localhost:4366.
ARG NEXT_PUBLIC_COLLAB_WS_URL=""
ENV NEXT_PUBLIC_COLLAB_WS_URL=${NEXT_PUBLIC_COLLAB_WS_URL}
ARG COLLAB_WS_ORIGIN=""
ENV COLLAB_WS_ORIGIN=${COLLAB_WS_ORIGIN}

# prisma generate è già fatto in builder-base (ereditato). Cache incrementale di
# Next su cache mount BuildKit: `next build` ricompila solo ciò che è cambiato
# tra una build e l'altra, invece di ripartire da zero.
# Misurato (16 GB, 4 core, build a freddo): senza tetto ~5,4 GB / 178 s; con heap
# 2 GB ~4,1 GB / 176 s; con in piu' la cache webpack spenta (next.config.ts) ~2,65 GB
# / 144 s. Con la cache spenta il mount .next/cache non serve piu'. Con 1,5 GB di
# heap la build andava in OOM (prima di spegnere la cache): non scendere sotto.
RUN NODE_OPTIONS=--max-old-space-size=2048 pnpm build

FROM base AS migrator

COPY --from=deps /app/node_modules ./node_modules
# pnpm-workspace.yaml serve anche qui: senza, `pnpm prisma …` fa un deps-status
# check che, non trovando gli overrides con cui è stato installato node_modules,
# lo considera stantio e tenta di purgarlo abortendo senza TTY
# (ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY). Copiarlo allinea la config.
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts
COPY scripts ./scripts

CMD ["pnpm", "prisma", "migrate", "deploy"]

FROM base AS collab

ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
# pnpm-workspace.yaml necessario per il deps-status check di `pnpm prisma
# generate` (vedi nota nello stage migrator): senza, pnpm prova a purgare
# node_modules e aborta senza TTY.
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
COPY tsconfig.json ./tsconfig.json
COPY prisma.config.ts ./prisma.config.ts
COPY prisma ./prisma
COPY src ./src
COPY services ./services

# Il sidecar importa @/generated/prisma/client (vedi services/collab/prisma.ts):
# il client serve anche in questa immagine, ma NON va rigenerato (schema da 54
# modelli, secondi sprecati a ogni build): si copia l'output già prodotto da
# `pnpm prisma generate` in builder-base, che è comunque sul percorso critico
# della build dell'app.
COPY --from=builder-base /app/src/generated/prisma ./src/generated/prisma

EXPOSE 4366

CMD ["node_modules/.bin/tsx", "services/collab/index.ts"]

# Sidecar PDF (Fase 5a editor preventivi): Chromium headless in un container
# dedicato, l'immagine dell'app resta senza browser.
#
# Perché NON estende `base` come tutti gli altri stage: Playwright non supporta
# musl/Alpine (nessun build ufficiale dei browser per musl), quindi il sidecar
# gira su Debian slim e pilota il chromium del sistema (pacchetto Debian) via
# PDF_CHROMIUM_PATH — playwright-core non scarica nessun browser.
FROM node:22.23.4-bookworm-slim AS pdf

WORKDIR /app

ENV NODE_ENV=production

# chromium: il browser che il sidecar pilota. fonts-liberation + fonts-noto-core:
# senza font di sistema il PDF esce con i glifi sbagliati o vuoti (l'immagine
# slim non ne ha nessuno). wget: usato dall'healthcheck del compose, stesso
# stile di quello dell'app (l'immagine slim non lo garantisce installato).
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core wget \
  && rm -rf /var/lib/apt/lists/*

# node_modules arriva dallo stage `deps`, dove è installato su Alpine (musl), e
# viene riusato qui su Debian (glibc). È sicuro perché questo processo carica
# SOLO playwright-core (JavaScript puro: i binari dei browser non li usa, vedi
# PDF_CHROMIUM_PATH) e tsx, il cui esbuild è un eseguibile Go linkato
# staticamente e quindi indipendente dalla libc. Nessun pacchetto con addon
# nativo (engine Prisma, ecc.) viene importato dal sidecar.
COPY --from=deps /app/node_modules ./node_modules

# Solo il minimo indispensabile: il sidecar è standalone (nessun import da src/,
# nessun accesso al DB), quindi niente prisma/prisma generate né sorgenti
# dell'app — a differenza dello stage `collab`, che invece li richiede. Il
# package.json di root serve a fissare il tipo di modulo con cui tsx interpreta
# i .ts, come in sviluppo.
COPY package.json ./package.json
COPY services/pdf ./services/pdf

# Utente non-root con gli stessi uid/gid 1001 dello stage `runner`; qui
# groupadd/useradd perché l'adduser di busybox (Alpine) su Debian non esiste con
# quella sintassi. La home serve a Chromium per profilo e file temporanei.
RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --create-home --home-dir /home/pdf pdf

USER pdf

ENV HOME=/home/pdf
ENV PDF_CHROMIUM_PATH=/usr/bin/chromium

EXPOSE 4367

CMD ["node_modules/.bin/tsx", "services/pdf/index.ts"]

FROM base AS runner

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

# pg_dump e pg_restore per l'esportazione dell'azienda (src/lib/pg-tools.ts).
# Stessa major del server (postgres:16-alpine): un dump di un client piu' nuovo
# non si legge. Se l'immagine del server cambia major, cambia anche questo.
RUN apk add --no-cache postgresql16-client

# Crea la dir uploads di proprietà di nextjs: così il volume Docker montato
# su /app/uploads viene inizializzato con i permessi corretti, evitando EACCES
# quando il backend storage "local" scrive i file come utente non-root.
RUN mkdir -p /app/uploads && chown -R nextjs:nodejs /app/uploads

# Cartella dei file su disco (HUB_FILES_DIR=/data/files nel compose self-host):
# di proprieta' di nextjs, cosi' il volume nuovo eredita i permessi.
RUN mkdir -p /data/files && chown nextjs:nodejs /data/files

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Le migration servono a runtime all'importatore (src/modules/imports/import.migrations.ts).
COPY --from=builder-base --chown=nextjs:nodejs /app/prisma/migrations ./prisma/migrations

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
