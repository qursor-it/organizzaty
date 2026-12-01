import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chromium, expect, type APIResponse } from "@playwright/test";
import { codeFor } from "../e2e/totp-code";

const project = `organizzaty-smoke-${randomBytes(5).toString("hex")}`;
const appPort = process.env.SMOKE_APP_PORT ?? "13000";
const wsPort = process.env.SMOKE_COLLAB_PORT ?? "14366";
const baseURL = `http://localhost:${appPort}`;
const wsURL = `ws://localhost:${wsPort}`;
const token = randomBytes(16).toString("hex");
const secret = () => randomBytes(32).toString("hex");
const env: NodeJS.ProcessEnv = {
  ...process.env,
  APP_URL: baseURL,
  HUB_APP_HOST_PORT: appPort,
  HUB_COLLAB_HOST_PORT: wsPort,
  HUB_PGDATA_VOLUME: `${project}-db`,
  HUB_FILES_VOLUME: `${project}-files`,
  POSTGRES_PASSWORD: secret(),
  AUTH_SECRET: secret(),
  PDF_INTERNAL_SECRET: secret(),
  EMAIL_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  HUB_SETUP_TOKEN: token,
  NEXT_PUBLIC_COLLAB_WS_URL: wsURL,
  COLLAB_WS_ORIGIN: wsURL,
  CRON_SECRET: "",
  CRON_INTERVAL_SECONDS: "3",
  SMTP_HOST: "",
};

const composeArgs = ["compose", "--env-file", ".env.selfhost.example", "-p", project, "-f", "docker-compose.selfhost.yml"];

function compose(args: string[], extraEnv: NodeJS.ProcessEnv = {}, capture = false): string {
  const command = spawnSync("docker", [...composeArgs, ...args], {
    env: { ...env, ...extraEnv }, encoding: "utf8", stdio: capture ? "pipe" : "inherit", timeout: 900_000,
  });
  if (command.error) throw command.error;
  if (command.status !== 0) throw new Error(`Docker Compose ${args[0]} non riuscito: ${command.stderr || command.status}`);
  return command.stdout ?? "";
}

interface ComposeService {
  environment: Record<string, string>;
  build?: { args: Record<string, string> };
}

function config(extraEnv?: NodeJS.ProcessEnv): Record<string, ComposeService> {
  return JSON.parse(compose(["config", "--format", "json"], extraEnv, true)).services;
}

function verifyConfig(): void {
  const services = config();
  const app = services.app.environment;
  assert.equal(app.HUB_SETUP_TOKEN, token);
  assert.throws(() => config({ HUB_SETUP_TOKEN: "" }), /HUB_SETUP_TOKEN/);
  assert.equal(app.ORGANIZZATY_HOSTED, undefined);
  assert.equal(app.HUB_FILES_DIR, "/data/files");
  for (const [service, roles] of [["app", ["APP", "PLATFORM", "EXPORT"]], ["collab", ["APP", "PLATFORM"]]] as const) {
    for (const role of roles) assert.equal(new URL(services[service].environment[`DATABASE_URL_${role}`]).username, `hub_${role.toLowerCase()}`);
  }
  assert.equal(app.CRON_SECRET, "");
  assert.equal(services.cron.environment.CRON_TICK_URL, "http://app:3000/api/internal/cron/tick");
  for (const [name, service] of Object.entries(services)) {
    const keys = Object.keys(service.environment);
    if (name !== "app") assert.ok(!keys.some((key) => /^(SMTP_|MAIL_FROM)/.test(key)), name);
    if (name !== "app" && name !== "cron") assert.ok(!keys.includes("CRON_SECRET"), name);
    assert.ok(!keys.some((key) => /^(NEXT_PUBLIC_)?CAPTCHA/.test(key)), name);
  }
  assert.ok(!Object.keys(services.cron.environment).some((key) => /^(DATABASE_URL|PDF|NEXTAUTH_SECRET)/.test(key)));
  const ws = services.app.build?.args;
  assert.equal(ws?.NEXT_PUBLIC_COLLAB_WS_URL, wsURL);
  assert.equal(ws?.COLLAB_WS_ORIGIN, wsURL);
  const proxy = config({ APP_URL: "https://organizzaty.example.test", NEXT_PUBLIC_COLLAB_WS_URL: "", COLLAB_WS_ORIGIN: "" });
  assert.equal(proxy.app.build?.args.NEXT_PUBLIC_COLLAB_WS_URL, "");
  assert.equal(proxy.app.build?.args.COLLAB_WS_ORIGIN, "");
}

async function created(response: APIResponse): Promise<{ id: string }> {
  assert.equal(response.status(), 201, await response.text());
  return (await response.json()).data;
}

async function smoke(): Promise<void> {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ baseURL });
    const email = "owner-release@example.test";
    const password = `${randomBytes(18).toString("base64url")}Aa1!`;
    const setup = await page.goto("/configura");
    assert.ok((await setup?.allHeaders())?.["content-security-policy"]?.includes(wsURL));
    assert.equal((await page.request.get("/licenses/excalidraw.txt")).status(), 200);
    for (const [field, value] of Object.entries({ token, organizationName: "Organizzaty smoke test", name: "Release Owner", email, password })) {
      await page.locator(`[name=${field}]`).fill(value);
    }
    await page.getByRole("button", { name: /Completa la configurazione/ }).click();
    await page.waitForURL("**/login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Accedi", exact: true }).click();
    await page.waitForURL("**/login/configura-totp");
    const totpSecret = (await page.locator("span.break-all.font-mono").textContent())?.trim();
    assert.ok(totpSecret);
    await page.getByLabel("Codice", { exact: true }).fill(codeFor(totpSecret));
    await page.getByRole("button", { name: "Conferma", exact: true }).click();
    await expect(page.getByRole("list", { name: "Codici di recupero" }).getByRole("listitem")).toHaveCount(10);
    await page.getByRole("button", { name: "Li ho salvati" }).click();
    await page.waitForURL("**/dashboard**");

    const api = page.request;
    const client = await created(await api.post("/api/v1/clients", { data: { name: "Cliente smoke test" } }));
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGN0AAAAASUVORK5CYII=", "base64");
    const attachment = await created(await api.post("/api/v1/attachments", { multipart: {
      entityType: "client", entityId: client.id, clientId: client.id,
      file: { name: "smoke.png", mimeType: "image/png", buffer: png },
    } }));
    const download = await api.get(`/api/v1/attachments/${attachment.id}/download`);
    assert.equal(download.status(), 200);
    assert.deepEqual(await download.body(), png);

    const quote = await created(await api.post("/api/v1/quotes", { data: {
      clientId: client.id, title: "Preventivo smoke test", lines: [{ title: "Analisi", quantity: 1, unitPrice: 100 }],
    } }));
    const version = await created(await api.post(`/api/v1/quotes/${quote.id}/versions`));
    const pdf = await api.get(`/api/v1/quotes/${quote.id}/versions/${version.id}/pdf`);
    assert.equal(pdf.status(), 200);
    assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
    await expect.poll(() => compose(["logs", "--no-color", "cron"], {}, true), { timeout: 30_000 }).toContain("[cron] ok");
    console.log("Self-hosting verificato: configurazione, TOTP, allegato, PDF e cron.");
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  verifyConfig();
  try {
    compose(["up", "-d", "--build", "--wait", "--wait-timeout", "180"]);
    await smoke();
  } finally {
    compose(["down", "--volumes"]);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
