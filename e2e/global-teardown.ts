import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { restoreDeletionSettingsIfDirty, restoreRegistrationSettingsIfDirty } from "./seed";

/**
 * Fine di ogni corsa degli e2e del team: rimette a posto `next-env.d.ts`.
 *
 * Il secondo e il terzo server di sviluppo (senza SMTP e della registrazione, vedi playwright.config.ts) hanno la
 * loro cartella di build, `.next-e2e-nosmtp` e `.next-e2e-registrazione`, e Next riscrive `next-env.d.ts` col percorso dei suoi tipi. Il file e'
 * versionato: con quel riferimento, su Jenkins (dove la cartella non esiste) `tsc` fallirebbe con
 * TS6053. Non si torna a un contenuto salvato prima perche' i server partono prima di ogni
 * setup: si rimette il percorso di `.next`, che e' quello del file versionato.
 */
export default async function globalTeardown(): Promise<void> {
  const file = path.resolve(__dirname, "..", "next-env.d.ts");
  try {
    const current = readFileSync(file, "utf8");
    const restored = current.replaceAll(".next-e2e-nosmtp/", ".next/").replaceAll(".next-e2e-registrazione/", ".next/");
    if (restored !== current) writeFileSync(file, restored);
  } catch {
    // Il file manca o non e' leggibile: niente da rimettere.
  }
  // Una corsa uccisa a meta' dello spec della registrazione puo' aver lasciato le impostazioni di prova
  // (interruttore acceso, fascia e testi dell'e2e): si torna alla base nota.
  const url = process.env.DATABASE_URL;
  if (!url) return;
  const db = new Client({ connectionString: url });
  try {
    await db.connect();
    await restoreRegistrationSettingsIfDirty(db);
    await restoreDeletionSettingsIfDirty(db);
  } catch {
    // Database non raggiungibile: niente da rimettere.
  } finally {
    await db.end().catch(() => undefined);
  }
}
