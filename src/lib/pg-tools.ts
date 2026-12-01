import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Writable } from "node:stream";

/**
 * Lancio degli strumenti Postgres (pg_dump, psql, pg_restore) come processi.
 * `pgTool` e' l'entrata per l'esportazione (connessione da un URL, uscita su un
 * flusso); `runPgTool` e' il livello sotto, con standard input e testo di uscita.
 *
 * La cartella dei binari e' `PG_BIN_DIR`; se lo strumento li' non c'e', vale il PATH. La password
 * passa sempre da `PGPASSWORD` nell'ambiente del processo, mai sulla riga di
 * comando, dove la vedrebbe chiunque legga l'elenco dei processi.
 */
export type PgConnection = {
  host: string;
  port: string;
  user: string;
  database: string;
  password: string;
};

export type PgToolResult = { stdout: string; stderr: string };

export type RunPgToolOptions = {
  /** Variabili d'ambiente in piu' (per esempio `PGPASSWORD`). */
  env?: Record<string, string>;
  /** Testo passato allo standard input del processo. */
  input?: string;
  /** Cartella dei binari; di default `PG_BIN_DIR`. */
  binDir?: string;
};

/** Scompone un URL `postgresql://utente:password@host:porta/database` (la query, per esempio `?schema=public`, si ignora). */
export function parsePgUrl(url: string): PgConnection {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    database: decodeURIComponent(u.pathname.replace(/^\//, "")),
    password: decodeURIComponent(u.password),
  };
}

/** Argomenti di connessione e ambiente per uno strumento Postgres: la password sta solo nell'ambiente. */
export function pgConnectionArgs(url: string): { args: string[]; env: Record<string, string> } {
  const c = parsePgUrl(url);
  return {
    args: ["-h", c.host, "-p", c.port, "-U", c.user, "-d", c.database],
    env: { PGPASSWORD: c.password },
  };
}

/** Il percorso dello strumento: in `binDir` se c'e' lo stesso file, altrimenti il nome nudo (lo cerca il PATH). */
function toolPath(tool: string, binDir: string | undefined): string {
  const name = process.platform === "win32" ? `${tool}.exe` : tool;
  if (binDir) {
    const full = join(binDir, name);
    if (existsSync(full)) return full;
  }
  return name;
}

function notFound(tool: string): Error {
  return new Error(`${tool} non trovato: imposta PG_BIN_DIR (cartella dei binari Postgres 16) o metti ${tool} nel PATH`);
}

export function runPgTool(tool: string, args: string[], options: RunPgToolOptions = {}): Promise<PgToolResult> {
  const binDir = options.binDir ?? (process.env.PG_BIN_DIR?.trim() || undefined);
  return new Promise((resolve, reject) => {
    const child = spawn(toolPath(tool, binDir), args, {
      env: { ...process.env, ...options.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", (error: NodeJS.ErrnoException) => reject(error.code === "ENOENT" ? notFound(tool) : error));
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${tool} terminato con codice ${code}: ${stderr.trim().slice(0, 2000)}`));
    });
    child.stdin.on("error", () => {
      /* il processo e' gia' uscito: l'errore vero arriva da "close" */
    });
    child.stdin.end(options.input ?? "");
  });
}

export type PgToolName = "pg_dump" | "pg_restore" | "psql";

export type PgToolOptions = {
  /** Connessione `postgresql://utente:password@host:porta/database`: password e database si passano senza metterli nei parametri. */
  url: string;
  /** Variabili d'ambiente in piu' (per esempio `PGOPTIONS`). */
  env?: Record<string, string>;
  /** Dove va lo standard output dello strumento (per esempio un dump senza `-f`). Non viene chiuso. */
  stdout?: Writable;
};

/** Una password sulla riga di comando la vede chiunque elenchi i processi: si rifiuta prima di lanciare. */
function assertNoPasswordInArgs(args: string[]): void {
  for (const arg of args) {
    const inUrl = /(^|=)[a-z][a-z0-9+.-]*:\/\/[^/?#\s]*:[^/?#\s@]*@/i.test(arg);
    const conninfo = /(^|\s)password\s*=/i.test(arg);
    if (inUrl || conninfo || /^--password(=|$)/.test(arg) || arg.startsWith("PGPASSWORD=")) {
      throw new Error("Password sulla riga di comando rifiutata: passa la connessione da `url`, la password va in PGPASSWORD");
    }
  }
}

/**
 * Lancia `pg_dump`, `pg_restore` o `psql` verso il database dell'URL. Host,
 * porta, utente e database vanno nei parametri; la password solo in
 * `PGPASSWORD`. Fallisce con il testo dell'errore dello strumento (`stderr`).
 */
export async function pgTool(name: PgToolName, args: string[], opts: PgToolOptions): Promise<void> {
  assertNoPasswordInArgs(args);
  const connection = pgConnectionArgs(opts.url);
  const binDir = process.env.PG_BIN_DIR?.trim() || undefined;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(toolPath(name, binDir), [...connection.args, ...args], {
      env: { ...process.env, ...connection.env, ...opts.env },
      stdio: ["ignore", opts.stdout ? "pipe" : "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 8000) stderr += chunk.toString("utf8");
    });
    if (opts.stdout && child.stdout) child.stdout.pipe(opts.stdout, { end: false });
    child.on("error", (error: NodeJS.ErrnoException) => reject(error.code === "ENOENT" ? notFound(name) : error));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${name} terminato con codice ${code}: ${stderr.trim().slice(0, 2000)}`));
    });
  });
}
