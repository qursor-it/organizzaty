/**
 * Configurazione SMTP del mailer di sistema, letta solo dall'ambiente.
 * Nessun valore predefinito per host, utente o mittente: senza `SMTP_HOST` il
 * mailer e' spento (solo log). I valori veri stanno nel file credenziale di
 * Jenkins, mai nel repository.
 */
export type MailEnv = Record<string, string | undefined>;

export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  fromName: string;
};

export type MailConfigResult =
  | { config: MailConfig }
  | { config: null; reason: "assente" }
  | { config: null; reason: "incompleta"; missing: string[] };

const DEFAULT_PORT = 465;
const DEFAULT_FROM_NAME = "Organizzaty";

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

function parseBool(value: string, fallback: boolean): boolean {
  const v = value.toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return fallback;
}

export function readMailConfig(env: MailEnv): MailConfigResult {
  const host = clean(env.SMTP_HOST);
  if (!host) return { config: null, reason: "assente" };

  const user = clean(env.SMTP_USER);
  const password = env.SMTP_PASSWORD ?? "";
  const from = clean(env.MAIL_FROM);
  const missing: string[] = [];
  if (!user) missing.push("SMTP_USER");
  if (!password) missing.push("SMTP_PASSWORD");
  if (!from) missing.push("MAIL_FROM");
  if (missing.length > 0) return { config: null, reason: "incompleta", missing };

  const parsedPort = Number.parseInt(clean(env.SMTP_PORT), 10);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : DEFAULT_PORT;
  const secure = parseBool(clean(env.SMTP_SECURE), port === 465);

  return {
    config: { host, port, secure, user, password, from, fromName: clean(env.MAIL_FROM_NAME) || DEFAULT_FROM_NAME },
  };
}
