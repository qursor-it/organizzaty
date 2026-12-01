import { afterEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { createMailer, maskEmail } from "./mailer.service";
import { readMailConfig } from "./mailer.config";

const base = { SMTP_HOST: "smtps.aruba.it", SMTP_USER: "noreply@qursor.it", SMTP_PASSWORD: "s3gr3to-xyz", MAIL_FROM: "noreply@qursor.it" };
const msg = { kind: "invitation", to: "mario@rossi.it", subject: "Ciao", text: "corpo con LINK-SEGRETO", html: "<p>x</p>" } as const;

afterEach(() => vi.restoreAllMocks());

describe("readMailConfig", () => {
  it("senza SMTP_HOST è assente", () => expect(readMailConfig({})).toEqual({ config: null, reason: "assente" }));
  it("host senza password è incompleta e dice quali variabili mancano", () =>
    expect(readMailConfig({ SMTP_HOST: "h", SMTP_USER: "u", MAIL_FROM: "a@b.it" })).toEqual({
      config: null,
      reason: "incompleta",
      missing: ["SMTP_PASSWORD"],
    }));
  it("la 465 è sicura per default, la 587 no", () => {
    expect(readMailConfig({ ...base }).config).toMatchObject({ port: 465, secure: true, fromName: "Organizzaty" });
    expect(readMailConfig({ ...base, SMTP_PORT: "587" }).config).toMatchObject({ port: 587, secure: false });
  });
  it("SMTP_SECURE esplicito vince sulla porta", () => {
    expect(readMailConfig({ ...base, SMTP_SECURE: "false" }).config).toMatchObject({ port: 465, secure: false });
  });
  it("il nome del mittente si può cambiare", () => {
    expect(readMailConfig({ ...base, MAIL_FROM_NAME: "Altro" }).config).toMatchObject({ fromName: "Altro" });
  });
});

describe("maskEmail", () => {
  it("lascia la prima lettera e il dominio", () => expect(maskEmail("mario@rossi.it")).toBe("m***@rossi.it"));
  it("un valore senza chiocciola è tutto coperto", () => expect(maskEmail("boh")).toBe("***"));
});

describe("sendMail", () => {
  it("non configurato: solo log, mai il corpo, risultato logged", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const r = await createMailer({ env: {} }).sendMail(msg);
    expect(r).toEqual({ status: "logged" });
    const out = JSON.stringify(log.mock.calls);
    expect(out).toContain("invitation");
    expect(out).not.toContain("LINK-SEGRETO");
    expect(out).not.toContain("mario@rossi.it");
    expect(out).toContain("m***@rossi.it");
  });
  it("il corpo si stampa solo in sviluppo con MAIL_LOG_BODY, mai in produzione", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await createMailer({ env: { MAIL_LOG_BODY: "true", NODE_ENV: "production" } }).sendMail(msg);
    expect(JSON.stringify(log.mock.calls)).not.toContain("LINK-SEGRETO");
    await createMailer({ env: { MAIL_LOG_BODY: "true", NODE_ENV: "development" } }).sendMail(msg);
    expect(JSON.stringify(log.mock.calls)).toContain("LINK-SEGRETO");
  });
  it("configurazione incompleta: avvisa una volta sola, con i nomi e non i valori", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mailer = createMailer({ env: { SMTP_HOST: "h", SMTP_USER: "u", MAIL_FROM: "a@b.it" } });
    expect((await mailer.sendMail(msg)).status).toBe("logged");
    await mailer.sendMail(msg);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain("SMTP_PASSWORD");
    expect(mailer.isMailConfigured()).toBe(false);
  });
  it("isMailConfigured è vero solo con la configurazione completa", () => {
    expect(createMailer({ env: base }).isMailConfigured()).toBe(true);
    expect(createMailer({ env: {} }).isMailConfigured()).toBe(false);
  });
  it("con il trasporto json: invia e ritorna sent", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const r = await createMailer({ env: base, transport }).sendMail(msg);
    expect(r.status).toBe("sent");
  });
  it("il trasporto che lancia: failed, nessuna eccezione, nessuna password nel log", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = { sendMail: vi.fn().mockRejectedValue(new Error("535 auth failed for s3gr3to-xyz")) } as never;
    const r = await createMailer({ env: base, transport }).sendMail(msg);
    expect(r.status).toBe("failed");
    expect(JSON.stringify(err.mock.calls)).not.toContain("s3gr3to-xyz");
    expect(JSON.stringify(err.mock.calls)).not.toContain("mario@rossi.it");
    expect(JSON.stringify(r)).not.toContain("s3gr3to-xyz");
  });
  it("del fallimento resta solo il codice", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = { sendMail: vi.fn().mockRejectedValue(Object.assign(new Error("x"), { code: "ETIMEDOUT" })) } as never;
    expect(await createMailer({ env: base, transport }).sendMail(msg)).toEqual({ status: "failed", reason: "ETIMEDOUT" });
  });
  it("toglie a capo da oggetto e destinatario (iniezione di intestazioni)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const sendMail = vi.fn().mockResolvedValue({ messageId: "x" });
    await createMailer({ env: base, transport: { sendMail } as never }).sendMail({ ...msg, subject: "A\r\nBcc: x@y.it", to: "a@b.it\r\nBcc: z@y.it" });
    const sent = sendMail.mock.calls[0]![0];
    expect(sent.subject).not.toMatch(/[\r\n]/);
    expect(sent.to).not.toMatch(/[\r\n]/);
  });
});
