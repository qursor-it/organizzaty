import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startSmtpStub } from "../../../e2e/smtp-stub";
import { createMailer } from "./mailer.service";

const env = (port: number) => ({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_SECURE: "false", SMTP_USER: "u", SMTP_PASSWORD: "p", MAIL_FROM: "noreply@qursor.it" });
const msg = { kind: "password_reset", to: "mario@rossi.it", subject: "Oggetto", text: "ciao", html: "<p>ciao</p>" } as const;
let stub: Awaited<ReturnType<typeof startSmtpStub>> | undefined;
afterEach(async () => {
  await stub?.close();
  stub = undefined;
  vi.restoreAllMocks();
});

describe("contro un SMTP vero (lo stub)", () => {
  it("consegna e il messaggio arriva con mittente e nome", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "smtp-"));
    stub = await startSmtpStub({ dir });
    const r = await createMailer({ env: env(stub.port) }).sendMail(msg);
    expect(r.status).toBe("sent");
    const eml = readFileSync(join(dir, readdirSync(dir)[0]!), "utf8");
    expect(eml).toContain("Organizzaty");
    expect(eml).toContain("noreply@qursor.it");
  });
  it("il server che chiude: failed, in tempi brevi", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stub = await startSmtpStub({ dir: tmpdir(), mode: "close" });
    expect((await createMailer({ env: env(stub.port) }).sendMail(msg)).status).toBe("failed");
  });
  it("il server che non risponde: failed entro i timeout, non appeso", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stub = await startSmtpStub({ dir: tmpdir(), mode: "silent" });
    const t0 = Date.now();
    expect((await createMailer({ env: env(stub.port) }).sendMail(msg)).status).toBe("failed");
    expect(Date.now() - t0).toBeLessThan(20_000);
  }, 25_000);
});
