import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Le variabili DATABASE_URL_* devono stare sul servizio giusto dei compose.
 * `DATABASE_URL_EXPORT` e' finita una volta sotto `collab` invece che sotto
 * l'app, e in produzione l'esportazione rispondeva "non configurata".
 * Parsing per righe e indentazione: `yaml` non e' tra le dipendenze.
 */
function serviceEnvKeys(file: string, service: string): Set<string> {
  const lines = readFileSync(join(process.cwd(), file), "utf8").split(/\r?\n/);
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const keys = new Set<string>();
  let inServices = false;
  let inService = false;
  let inEnv = false;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = indentOf(line);
    const text = line.trim();
    if (indent === 0) {
      inServices = text === "services:";
      inService = inEnv = false;
    } else if (inServices && indent === 2) {
      inService = text === `${service}:`;
      inEnv = false;
    } else if (inService && indent === 4) {
      inEnv = text === "environment:";
    } else if (inService && inEnv && indent === 6) {
      const m = /^([A-Z0-9_]+):/.exec(text);
      if (m) keys.add(m[1]);
    }
  }
  return keys;
}

function hasLine(file: string, wanted: string): boolean {
  return readFileSync(join(process.cwd(), file), "utf8")
    .split(/\r?\n/)
    .some((l) => l.trim() === wanted);
}

const SMTP_KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "MAIL_FROM_NAME"];

const CAPTCHA_KEYS = ["CAPTCHA_PROVIDER", "CAPTCHA_SITE_KEY", "CAPTCHA_SECRET_KEY"];

const file = "docker-compose.selfhost.yml";
const app = "app";

describe(file, () => {
  it("usa il WebSocket locale di default e accetta un valore vuoto per il reverse proxy", () => {
    expect(hasLine(file, "NEXT_PUBLIC_COLLAB_WS_URL: ${NEXT_PUBLIC_COLLAB_WS_URL-ws://localhost:4366}")).toBe(true);
    expect(hasLine(file, "COLLAB_WS_ORIGIN: ${COLLAB_WS_ORIGIN-ws://localhost:4366}")).toBe(true);
  });

  it("richiede un codice di primo avvio e usa la modalità self-hosted", () => {
    const keys = serviceEnvKeys(file, app);
    expect(hasLine(file, "HUB_SETUP_TOKEN: ${HUB_SETUP_TOKEN:?imposta HUB_SETUP_TOKEN (openssl rand -hex 16)}")).toBe(true);
    expect(keys.has("ORGANIZZATY_HOSTED")).toBe(false);
  });
  it(`il servizio ${app} ha i tre URL dei ruoli`, () => {
    const keys = serviceEnvKeys(file, app);
    expect(keys.has("DATABASE_URL_APP")).toBe(true);
    expect(keys.has("DATABASE_URL_PLATFORM")).toBe(true);
    expect(keys.has("DATABASE_URL_EXPORT")).toBe(true);
  });

  it("collab ha DATABASE_URL_APP e DATABASE_URL_PLATFORM", () => {
    const keys = serviceEnvKeys(file, "collab");
    expect(keys.has("DATABASE_URL_APP")).toBe(true);
    expect(keys.has("DATABASE_URL_PLATFORM")).toBe(true);
  });

  it(`${app} riceve CRON_SECRET solo se definita: niente AUTH_SECRET come valore`, () => {
    expect(serviceEnvKeys(file, app).has("CRON_SECRET")).toBe(true);
    expect(hasLine(file, "CRON_SECRET: ${CRON_SECRET:-}")).toBe(true);
    expect(hasLine(file, "CRON_SECRET: ${CRON_SECRET:-${AUTH_SECRET}}")).toBe(false);
  });

  it("il servizio cron esiste, ha CRON_SECRET e chiama l'app sulla rete interna", () => {
    const keys = serviceEnvKeys(file, "cron");
    expect(keys.has("CRON_SECRET")).toBe(true);
    expect(keys.has("CRON_TICK_URL")).toBe(true);
    expect(hasLine(file, `CRON_TICK_URL: http://${app}:3000/api/internal/cron/tick`)).toBe(true);
    // Al cron bastano il segreto e l'indirizzo: niente database. AUTH_SECRET serve solo a derivare l'hash
    // (NEXTAUTH_SECRET e il resto no); il valore di CRON_SECRET non ricade mai su AUTH_SECRET.
    expect([...keys].filter((k) => k.startsWith("DATABASE_URL") || k === "NEXTAUTH_SECRET" || k.includes("PDF"))).toEqual([]);
    expect(keys.has("AUTH_SECRET")).toBe(true);
    expect(hasLine(file, "CRON_SECRET: ${CRON_SECRET:-}")).toBe(true);
  });

  it("il servizio cron deriva l'hash con sha256sum e manda in rete solo quello", () => {
    const text = readFileSync(join(process.cwd(), file), "utf8");
    expect(text).toContain("printf 'cron:%s' \"$$AUTH_SECRET\" | sha256sum | cut -d' ' -f1");
    expect(text).toContain('--header "x-cron-secret: $$secret"');
    expect(text).not.toContain("x-cron-secret: $${CRON_SECRET}");
    expect(text).not.toContain("x-cron-secret: $${AUTH_SECRET}");
  });

  it("CRON_SECRET non e' finita nel servizio sbagliato", () => {
    for (const service of ["collab", "pdf", "migrate", "postgres", "postgres-backup"]) {
      expect(serviceEnvKeys(file, service).has("CRON_SECRET"), service).toBe(false);
    }
  });

  it(`${app} ha le variabili SMTP, con il vuoto ammesso`, () => {
    const keys = serviceEnvKeys(file, app);
    for (const k of SMTP_KEYS) {
      expect(keys.has(k), k).toBe(true);
      // Mai `:?`: senza credenziali il deploy non deve fermarsi.
      expect(hasLine(file, `${k}: \${${k}:-}`), k).toBe(true);
    }
  });

  it("le variabili SMTP non stanno su collab, pdf, migrate né cron", () => {
    for (const service of ["collab", "pdf", "migrate", "cron"]) {
      const keys = serviceEnvKeys(file, service);
      for (const k of SMTP_KEYS) expect(keys.has(k), `${k} sotto ${service}`).toBe(false);
    }
  });

  it("la registrazione con CAPTCHA resta fuori dalla configurazione self-hosted", () => {
    const keys = serviceEnvKeys(file, app);
    for (const k of CAPTCHA_KEYS) {
      expect(keys.has(k), k).toBe(false);
    }
  });

  it("le variabili del CAPTCHA non stanno su collab, pdf, migrate né cron", () => {
    for (const service of ["collab", "pdf", "migrate", "cron", "postgres", "postgres-backup"]) {
      const keys = serviceEnvKeys(file, service);
      for (const k of CAPTCHA_KEYS) expect(keys.has(k), `${k} sotto ${service}`).toBe(false);
    }
  });

  it("la chiave segreta del CAPTCHA non e' mai una variabile pubblica", () => {
    const text = readFileSync(join(process.cwd(), file), "utf8");
    expect(text).not.toMatch(/NEXT_PUBLIC_CAPTCHA/);
  });
});
