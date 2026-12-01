import nodemailer, { type Transporter } from "nodemailer";
import { readMailConfig, type MailConfig, type MailEnv } from "./mailer.config";

export type { MailConfig } from "./mailer.config";
export { readMailConfig } from "./mailer.config";

export type MailKind = "invitation" | "password_reset" | "export_ready" | "subscription_warning" | "deletion" | "security_notice" | "support_access" | "registration";

export interface MailMessage {
  kind: MailKind;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type MailResult =
  | { status: "sent"; messageId: string }
  | { status: "logged" } // SMTP non configurato
  | { status: "failed"; reason: string }; // breve, senza segreti

/** "mario@rossi.it" diventa "m***@rossi.it": nei log non resta l'indirizzo intero. */
export function maskEmail(address: string): string {
  const clean = address.replace(/[\r\n]/g, "").trim();
  const at = clean.lastIndexOf("@");
  if (at < 1) return "***";
  return `${clean[0]}***${clean.slice(at)}`;
}

/** Toglie a capo e altri caratteri di controllo: niente iniezione di intestazioni. */
function singleLine(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(new RegExp(String.fromCharCode(0x2028) + "|" + String.fromCharCode(0x2029), "g"), " ").trim();
}

/**
 * Motivo breve e senza segreti: solo il codice dell'errore (`ETIMEDOUT`, `EAUTH`,
 * `ECONNREFUSED`) o il codice di risposta SMTP. Mai `error.message`, che puo'
 * contenere la password o l'indirizzo.
 */
function scrub(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; responseCode?: unknown };
    if (typeof e.code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(e.code)) return e.code;
    if (typeof e.responseCode === "number") return `SMTP ${e.responseCode}`;
  }
  return "errore sconosciuto";
}

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function createRealTransport(config: MailConfig): Transporter {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    // Senza SSL si pretende STARTTLS, tranne verso la macchina stessa (lo stub SMTP delle prove non lo annuncia).
    requireTLS: !config.secure && !isLoopback(config.host),
  });
}

export function createMailer(deps: { env?: MailEnv; transport?: Transporter } = {}) {
  const getEnv = () => deps.env ?? process.env;
  let lazyTransport: Transporter | undefined;
  let warnedIncomplete = false;

  function isMailConfigured(): boolean {
    return readMailConfig(getEnv()).config !== null;
  }

  async function sendMail(message: MailMessage): Promise<MailResult> {
    const to = singleLine(message.to);
    const masked = maskEmail(to);
    try {
      const read = readMailConfig(getEnv());
      if (read.config === null) {
        if (read.reason === "incompleta" && !warnedIncomplete) {
          warnedIncomplete = true;
          console.warn(`[mail] configurazione SMTP incompleta: mancano ${read.missing.join(", ")}`);
        }
        console.info("[mail]", JSON.stringify({ kind: message.kind, to: masked, status: "logged" }));
        if (getEnv().MAIL_LOG_BODY === "true" && getEnv().NODE_ENV !== "production") {
          console.info("[mail] corpo (solo sviluppo)", message.text);
        }
        return { status: "logged" };
      }
      const config = read.config;
      const transport = deps.transport ?? (lazyTransport ??= createRealTransport(config));
      const info = await transport.sendMail({
        from: { name: singleLine(config.fromName), address: singleLine(config.from) },
        to,
        subject: singleLine(message.subject),
        text: message.text,
        html: message.html,
      });
      console.info("[mail]", JSON.stringify({ kind: message.kind, to: masked, status: "sent" }));
      return { status: "sent", messageId: String((info as { messageId?: unknown }).messageId ?? "") };
    } catch (error) {
      const reason = scrub(error);
      console.error("[mail] invio fallito", JSON.stringify({ kind: message.kind, to: masked, reason }));
      return { status: "failed", reason };
    }
  }

  return { sendMail, isMailConfigured };
}

const defaultMailer = createMailer();

export const sendMail = defaultMailer.sendMail;
export const isMailConfigured = defaultMailer.isMailConfigured;
