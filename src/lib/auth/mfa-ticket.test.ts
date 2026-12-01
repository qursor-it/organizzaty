import { beforeEach, describe, expect, it, vi } from "vitest";

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (store.has(name) ? { value: store.get(name) } : undefined),
    set: (name: string, value: string) => void store.set(name, value),
    delete: (name: string) => void store.delete(name),
  }),
}));

import {
  ENROLL_TICKET_TTL_MS,
  ENROLLED_TICKET_TTL_MS,
  MFA_TICKET_COOKIE,
  VERIFY_TICKET_TTL_MS,
  issueTicket,
  peekTicketCookie,
  setTicketCookie,
  signTicket,
  takeTicketCookie,
  verifyTicket,
} from "./mfa-ticket";
import { signSession } from "./session";

const SECRET = "segreto-di-prova";
const base = { userId: "u1", method: "password", mode: "verify", jti: "j1" } as const;

beforeEach(() => {
  store.clear();
  vi.stubEnv("AUTH_SECRET", SECRET);
});

describe("verifyTicket", () => {
  it("un biglietto firmato e non scaduto si legge", () => {
    const t = signTicket({ ...base, exp: 2000 }, SECRET);
    expect(verifyTicket(t, SECRET, 1000)).toEqual({ ...base, exp: 2000 });
  });

  it("scaduto: null", () => {
    expect(verifyTicket(signTicket({ ...base, exp: 2000 }, SECRET), SECRET, 2001)).toBeNull();
  });

  it("firma cambiata o segreto diverso: null", () => {
    const t = signTicket({ ...base, exp: 2000 }, SECRET);
    expect(verifyTicket(t, "altro", 1000)).toBeNull();
    const [data] = t.split(".");
    expect(verifyTicket(`${data}.AAAA`, SECRET, 1000)).toBeNull();
  });

  it("payload cambiato (altro utente) con la firma vecchia: null", () => {
    const t = signTicket({ ...base, exp: 2000 }, SECRET);
    const sig = t.split(".")[1];
    const forged = Buffer.from(JSON.stringify({ ...base, userId: "u2", exp: 2000 })).toString("base64url");
    expect(verifyTicket(`${forged}.${sig}`, SECRET, 1000)).toBeNull();
  });

  it("una sessione firmata con lo stesso segreto non vale come biglietto", () => {
    expect(verifyTicket(signSession({ userId: "u1", exp: 2000 }, SECRET), SECRET, 1000)).toBeNull();
  });

  it("metodo o modalita' sconosciuti: null", () => {
    expect(verifyTicket(signTicket({ ...base, mode: "x" as never, exp: 2000 }, SECRET), SECRET, 1000)).toBeNull();
    expect(verifyTicket(signTicket({ ...base, method: "x" as never, exp: 2000 }, SECRET), SECRET, 1000)).toBeNull();
  });

  it("spazzatura: null senza eccezioni", () => {
    for (const junk of ["", "a", "a.b", "a.b.c", "....", "e30.e30"]) expect(verifyTicket(junk, SECRET)).toBeNull();
  });
});

describe("cookie del biglietto", () => {
  it("5 minuti per il codice, 15 per l'attivazione", () => {
    expect(issueTicket({ userId: "u1", method: "password", mode: "verify" }).maxAgeSeconds).toBe(VERIFY_TICKET_TTL_MS / 1000);
    expect(issueTicket({ userId: "u1", method: "password", mode: "enroll" }).maxAgeSeconds).toBe(ENROLL_TICKET_TTL_MS / 1000);
    expect(issueTicket({ userId: "u1", method: "password", mode: "enrolled" }).maxAgeSeconds).toBe(ENROLLED_TICKET_TTL_MS / 1000);
  });

  it("set, peek e take: il take cancella", async () => {
    await setTicketCookie({ userId: "u1", method: "password", mode: "enroll" });
    expect(await peekTicketCookie()).toMatchObject({ userId: "u1", method: "password", mode: "enroll" });
    expect(await peekTicketCookie()).not.toBeNull();
    const raw = store.get(MFA_TICKET_COOKIE);
    expect(await takeTicketCookie()).toBe(raw);
    expect(store.has(MFA_TICKET_COOKIE)).toBe(false);
    expect(await takeTicketCookie()).toBeNull();
  });
});
