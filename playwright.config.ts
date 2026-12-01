import path from "node:path";
import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { STORAGE_STATE } from "./e2e/seed";

/**
 * Configurazione E2E (vedi docs/TESTING.md § E2E).
 *
 * Playwright avvia da sé tutto ciò che serve al flusso completo del
 * documento preventivo — app, sidecar PDF, doppio dello storage — e riusa i
 * processi già in ascolto in locale (`reuseExistingServer`). Un server di sviluppo già
 * avviato a mano viene quindi riusato così com'è: se non ha le variabili S3
 * qui sotto, la generazione della versione fallisce sullo storage. In quel caso
 * fermalo e lascia partire Playwright.
 */

const PDF_PORT = process.env.PDF_PORT ?? "4367";
const S3_PORT = process.env.E2E_S3_PORT ?? "4398";
const COLLAB_PORT = process.env.COLLAB_PORT ?? "4366";
const APP_URL = process.env.BASE_URL ?? "http://localhost:3000";

/**
 * Segreto del canale app → sidecar PDF, condiviso fra i due processi avviati
 * qui sotto. Il ripiego è un valore FISSO e non casuale di proposito: con
 * `reuseExistingServer` un sidecar già in ascolto da un run precedente deve
 * restare compatibile, altrimenti "Genera versione" tornerebbe 401.
 */
const PDF_INTERNAL_SECRET =
  process.env.PDF_INTERNAL_SECRET?.trim() || "e2e-pdf-internal-secret";

/**
 * Porta dello stub SMTP degli e2e (e2e/smtp-stub.ts). Lo avvia lo spec che legge le email
 * (e2e/recupero-password.spec.ts, `beforeAll`) e lo chiude a fine spec; qui l'app ci punta.
 * Con lo stub spento l'invio fallisce in silenzio (connessione rifiutata), come con un SMTP giu'.
 */
const E2E_SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? "4397");

/**
 * Secondo server dell'app, senza nessuna variabile SMTP_*: serve a provare cosa vede chi invita
 * quando l'app non puo' mandare email (e2e/inviti.spec.ts). Ha la sua cartella di build e usa
 * 127.0.0.1 (i cookie sono per host: la sessione non si mescola con quella di localhost:3000).
 */
const NO_SMTP_PORT = process.env.E2E_NO_SMTP_PORT ?? "3100";
const NO_SMTP_ORIGIN = `http://127.0.0.1:${NO_SMTP_PORT}`;

/**
 * Storage e sidecar per il processo `next dev` avviato da qui. Next non
 * sovrascrive le variabili già presenti nell'ambiente, quindi questi valori
 * hanno la precedenza sul `.env` (dove il bucket di sviluppo non è configurato).
 */
const appEnv = {
  ORGANIZZATY_HOSTED: "true",
  APP_URL,
  NEXTAUTH_URL: APP_URL,
  NEXT_PUBLIC_COLLAB_WS_URL: `ws://localhost:${COLLAB_PORT}`,
  COLLAB_WS_ORIGIN: `ws://localhost:${COLLAB_PORT}`,
  COLLAB_INTERNAL_URL: `http://127.0.0.1:${COLLAB_PORT}`,
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: String(E2E_SMTP_PORT),
  SMTP_SECURE: "false",
  SMTP_USER: "e2e",
  SMTP_PASSWORD: "e2e-smtp",
  MAIL_FROM: "noreply@qursor.local",
  MAIL_FROM_NAME: "Organizzaty",
  S3_ENDPOINT: `http://127.0.0.1:${S3_PORT}`,
  S3_BUCKET: "hub-e2e",
  S3_ACCESS_KEY_ID: "e2e",
  S3_SECRET_ACCESS_KEY: "e2e-secret",
  S3_REGION: "eu-central-1",
  S3_FORCE_PATH_STYLE: "true",
  PDF_INTERNAL_URL: `http://127.0.0.1:${PDF_PORT}`,
  PDF_INTERNAL_SECRET,
  // Il cron degli e2e non deve sincronizzare caselle email (di altre prove nel DB, mai un IMAP vero).
  EMAIL_SYNC_DISABLED: "true",
  // Chiave dei segreti cifrati nel database (anche il segreto TOTP): fissa per gli e2e, mai quella vera.
  EMAIL_ENCRYPTION_KEY: process.env.EMAIL_ENCRYPTION_KEY?.trim() || "ZTJlLWNoaWF2ZS10b3RwLTMyLWJ5dGUtZml4YSEhISE=",
  // Sidecar e storage sono in locale: nessun proxy di mezzo.
  NO_PROXY: "localhost,127.0.0.1",
  no_proxy: "localhost,127.0.0.1",
  // RLS (fase B1): l'app gira sul ruolo app e sul ruolo piattaforma, se gli URL
  // sono nell'ambiente. Il seed (e2e/seed.ts) resta sul proprietario: DATABASE_URL.
  ...(process.env.DATABASE_URL_APP ? { DATABASE_URL_APP: process.env.DATABASE_URL_APP } : {}),
  ...(process.env.DATABASE_URL_PLATFORM ? { DATABASE_URL_PLATFORM: process.env.DATABASE_URL_PLATFORM } : {}),
  // Esportazione dell'azienda (B2): il job lancia pg_dump con il ruolo di esportazione.
  ...(process.env.DATABASE_URL_EXPORT ? { DATABASE_URL_EXPORT: process.env.DATABASE_URL_EXPORT } : {}),
  ...(process.env.PG_BIN_DIR ? { PG_BIN_DIR: process.env.PG_BIN_DIR } : {}),
};

const noSmtpEnv = {
  ...appEnv,
  SMTP_HOST: "",
  SMTP_PORT: "",
  SMTP_SECURE: "",
  SMTP_USER: "",
  SMTP_PASSWORD: "",
  MAIL_FROM: "",
  APP_URL: NO_SMTP_ORIGIN,
  NEXTAUTH_URL: NO_SMTP_ORIGIN,
  NEXT_DIST_DIR: ".next-e2e-nosmtp",
};

/**
 * Terzo server dell'app, per la registrazione aperta (e2e/registrazione.spec.ts). Il pannello rifiuta di
 * accendere la registrazione se APP_URL non e' https con un nome pubblico, e non si indebolisce quel controllo
 * per i test: questo server ha un APP_URL finto ma valido (`https://registrazione.qursor.test`), cosi' i link
 * nelle email puntano a un indirizzo che non si apre. Lo spec ne prende il percorso e lo apre su questo server
 * (127.0.0.1:REG_PORT). NEXTAUTH_URL resta l'indirizzo vero, SMTP e' lo stub come per il primo server, la
 * cartella di build e' a parte.
 */
const REG_PORT = process.env.E2E_REGISTRATION_PORT ?? "3200";
const REG_ORIGIN = `http://127.0.0.1:${REG_PORT}`;

const registrationEnv = {
  ...appEnv,
  APP_URL: "https://registrazione.qursor.test",
  NEXTAUTH_URL: REG_ORIGIN,
  NEXT_DIST_DIR: ".next-e2e-registrazione",
};

/** Chromium di sistema: `PLAYWRIGHT_CHROMIUM_PATH` per gli ambienti senza download. */
const chromium = {
  ...devices["Desktop Chrome"],
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH ?? undefined,
  },
};

export default defineConfig({
  testDir: "./e2e",
  // Rimette a posto next-env.d.ts, che il secondo server di sviluppo riscrive (vedi il file).
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  // In sviluppo la prima navigazione compila la pagina, e generare una versione
  // significa stampare un PDF: il default di 30s non basta.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? "github" : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: APP_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    // Semina il database e fa un solo login, salvando la sessione: i test non
    // ripassano dal modulo di accesso (che ha un rate limit per email).
    { name: "setup", testMatch: /.*\.setup\.ts/, use: chromium },
    {
      name: "chromium",
      use: { ...chromium, storageState: STORAGE_STATE },
      dependencies: ["setup"],
    },
  ],
  webServer: process.env.E2E_EXTERNAL_SERVER === "true"
    ? undefined
    : [
        {
          // E2E_APP_COMMAND="pnpm start" prova una build di produzione (dopo `NEXT_STANDALONE=false pnpm build`).
          command: process.env.E2E_APP_COMMAND ?? "pnpm dev",
          url: APP_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          env: appEnv,
        },
        {
          command: `pnpm exec next dev --turbopack -p ${NO_SMTP_PORT}`,
          url: `${NO_SMTP_ORIGIN}/login`,
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          env: noSmtpEnv,
        },
        {
          command: `pnpm exec next dev --turbopack -p ${REG_PORT}`,
          url: `${REG_ORIGIN}/login`,
          reuseExistingServer: !process.env.CI,
          timeout: 180_000,
          env: registrationEnv,
        },
        {
          // Sidecar di stampa: senza, "Genera versione" resta senza PDF.
          command: "pnpm dev:pdf",
          url: `http://127.0.0.1:${PDF_PORT}/healthz`,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
          env: {
            PDF_INTERNAL_SECRET,
            PDF_CHROMIUM_PATH:
              process.env.PDF_CHROMIUM_PATH ??
              process.env.PLAYWRIGHT_CHROMIUM_PATH ??
              "",
          },
        },
        {
          // Sidecar collaborativo: senza, la pagina nota ripiega sull'editor
          // offline e note-editor.spec.ts non proverebbe Yjs né il write-back.
          // Usa AUTH_SECRET del .env, lo stesso dell'app (il valore di default
          // compromesso lo fa rifiutare di partire).
          command: "pnpm exec tsx services/collab/index.ts",
          port: Number(COLLAB_PORT),
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
        {
          command: "pnpm exec tsx e2e/s3-stub.ts",
          url: `http://127.0.0.1:${S3_PORT}/`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
          env: { E2E_S3_PORT: S3_PORT },
        },
      ],
});
