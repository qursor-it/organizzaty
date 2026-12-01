/**
 * URL dei due ruoli Postgres della RLS: `DATABASE_URL_APP` (ruolo app, filtrato
 * dalle policy) e `DATABASE_URL_PLATFORM` (ruolo piattaforma, `BYPASSRLS`).
 * Ripiego su `DATABASE_URL` (il proprietario): l'app parte anche senza ruoli,
 * ma allora la RLS non vale. Una stringa vuota vale come assente.
 */
export function databaseUrls(env: Record<string, string | undefined> = process.env): { app: string; platform: string } {
  const base = env.DATABASE_URL?.trim() || undefined;
  const app = env.DATABASE_URL_APP?.trim() || base;
  const platform = env.DATABASE_URL_PLATFORM?.trim() || base;
  if (!app || !platform) {
    throw new Error("DATABASE_URL mancante: servono DATABASE_URL oppure DATABASE_URL_APP e DATABASE_URL_PLATFORM");
  }
  return { app, platform };
}

/** Come `databaseUrls`, ma senza lanciare: gli URL mancanti diventano stringhe vuote (usata dall'import di db.ts). */
export function databaseUrlsOrEmpty(env: Record<string, string | undefined> = process.env): { app: string; platform: string } {
  try {
    return databaseUrls(env);
  } catch {
    return { app: env.DATABASE_URL_APP?.trim() ?? "", platform: env.DATABASE_URL_PLATFORM?.trim() ?? "" };
  }
}

/**
 * URL del ruolo dell'esportazione (`hub_export`, sola lettura, con CREATEDB).
 * Senza `DATABASE_URL_EXPORT` (o vuota) vale `null`: l'esportazione e' "non
 * configurata" e non c'e' ripiego sul proprietario.
 */
export function exportDatabaseUrl(env: Record<string, string | undefined> = process.env): string | null {
  return env.DATABASE_URL_EXPORT?.trim() || null;
}

type RoleRow = { current_user: string; bypass: boolean | null; super: boolean | null };

/**
 * Riga di log d'avvio: quale ruolo usa l'app e se la RLS vale. Non contiene mai
 * l'URL ne' la password. Non lancia: un errore diventa un avviso.
 */
export async function describeAppRole(
  query: () => Promise<RoleRow[]>,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const missing = !env.DATABASE_URL_APP?.trim();
  try {
    const [row] = await query();
    if (!row) return "[db] ruolo app sconosciuto: nessuna riga";
    const active = !row.bypass && !row.super;
    const state = active ? "RLS attiva" : "RLS spenta (superuser o BYPASSRLS)";
    const warning = missing ? ". RLS spenta: DATABASE_URL_APP assente" : "";
    return `[db] ruolo app: ${row.current_user}, ${state}${warning}`;
  } catch (error) {
    const reason = error instanceof Error ? error.name : "errore";
    const warning = missing ? ". RLS spenta: DATABASE_URL_APP assente" : "";
    return `[db] ruolo app non verificabile (${reason})${warning}`;
  }
}
