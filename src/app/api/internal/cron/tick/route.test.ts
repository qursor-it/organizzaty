import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runCronTick = vi.hoisted(() => vi.fn());
vi.mock("@/modules/subscriptions/subscription.cron", () => ({ runCronTick }));

import { DELETE, GET, PATCH, POST, PUT } from "./route";

const URL_TICK = "http://localhost/api/internal/cron/tick";
const call = (headers: Record<string, string> = {}) => POST(new NextRequest(URL_TICK, { method: "POST", headers }));
const saved = { cron: process.env.CRON_SECRET, auth: process.env.AUTH_SECRET, next: process.env.NEXTAUTH_SECRET };
const derive = (auth: string) => createHash("sha256").update(`cron:${auth}`).digest("hex");

beforeEach(() => {
  runCronTick.mockReset().mockResolvedValue({ steps: [{ name: "aziende", ok: true, detail: "0 aziende" }] });
  process.env.CRON_SECRET = "segreto-lungo-e-casuale";
  delete process.env.AUTH_SECRET;
  delete process.env.NEXTAUTH_SECRET;
});
afterEach(() => {
  for (const [key, value] of [["CRON_SECRET", saved.cron], ["AUTH_SECRET", saved.auth], ["NEXTAUTH_SECRET", saved.next]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("POST /api/internal/cron/tick", () => {
  it("senza CRON_SECRET accetta l'hash derivato da AUTH_SECRET e rifiuta AUTH_SECRET grezzo", async () => {
    delete process.env.CRON_SECRET;
    process.env.AUTH_SECRET = "chiave-di-sessione";
    expect((await call({ "x-cron-secret": "chiave-di-sessione" })).status).toBe(401);
    expect((await call({ "x-cron-secret": derive("chiave-di-sessione") })).status).toBe(200);
    expect(runCronTick).toHaveBeenCalledTimes(1);
  });

  it("con CRON_SECRET vuoto usa l'hash derivato, anche da NEXTAUTH_SECRET", async () => {
    process.env.CRON_SECRET = "";
    process.env.NEXTAUTH_SECRET = "altra-chiave";
    expect((await call({ "x-cron-secret": derive("altra-chiave") })).status).toBe(200);
  });

  it("CRON_SECRET dedicato vince sul valore derivato", async () => {
    process.env.AUTH_SECRET = "chiave-di-sessione";
    expect((await call({ "x-cron-secret": derive("chiave-di-sessione") })).status).toBe(401);
    expect((await call({ "x-cron-secret": "segreto-lungo-e-casuale" })).status).toBe(200);
  });

  it("senza CRON_SECRET risponde 503 e non parte nulla", async () => {
    delete process.env.CRON_SECRET;
    const res = await call({ "x-cron-secret": "qualcosa" });
    expect(res.status).toBe(503);
    expect(runCronTick).not.toHaveBeenCalled();
  });

  it("con CRON_SECRET vuoto risponde 503", async () => {
    process.env.CRON_SECRET = "  ";
    expect((await call({ "x-cron-secret": "  " })).status).toBe(503);
    expect(runCronTick).not.toHaveBeenCalled();
  });

  it("segreto assente o sbagliato risponde 401", async () => {
    expect((await call()).status).toBe(401);
    expect((await call({ "x-cron-secret": "sbagliato" })).status).toBe(401);
    expect(runCronTick).not.toHaveBeenCalled();
  });

  it("un segreto di lunghezza diversa non lancia", async () => {
    const res = await call({ "x-cron-secret": "x".repeat(500) });
    expect(res.status).toBe(401);
    expect((await call({ "x-cron-secret": "segreto-lungo-e-casuale-e-piu-lungo" })).status).toBe(401);
  });

  it("segreto giusto: 200 con i passi", async () => {
    const res = await call({ "x-cron-secret": "segreto-lungo-e-casuale" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { steps: [{ name: "aziende", ok: true, detail: "0 aziende" }] } });
    expect(runCronTick).toHaveBeenCalledTimes(1);
  });

  it("senza ORGANIZZATY_HOSTED (installazione propria) con il segreto giusto risponde 200", async () => {
    const hosted = process.env.ORGANIZZATY_HOSTED;
    delete process.env.ORGANIZZATY_HOSTED;
    try {
      const res = await call({ "x-cron-secret": "segreto-lungo-e-casuale" });
      expect(res.status).toBe(200);
      expect(runCronTick).toHaveBeenCalledTimes(1);
      expect((await call()).status).toBe(401);
    } finally {
      if (hosted === undefined) delete process.env.ORGANIZZATY_HOSTED;
      else process.env.ORGANIZZATY_HOSTED = hosted;
    }
  });

  it("gli altri metodi rispondono 405", async () => {
    for (const handler of [GET, PUT, PATCH, DELETE]) {
      const res = handler();
      expect(res.status).toBe(405);
      expect(res.headers.get("Allow")).toBe("POST");
    }
  });
});
