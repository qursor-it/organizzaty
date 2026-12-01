import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectDb, platformDb } from "@/lib/db";
import type { PlatformAdminActor } from "@/lib/platform/as-platform";

/**
 * Interruttori, testi legali e tetto della registrazione aperta, sul database vero: non si accende senza
 * le precondizioni (lo decide il servizio, non il form), si spegne sempre, ogni modifica lascia la sua riga
 * di registro e `assertRegistrationOpen` ricontrolla tutto a ogni chiamata. La riga unica di
 * `PlatformSettings`, la fascia `team` e l'ambiente si rimettono come erano dopo ogni prova.
 */
const authMock = vi.hoisted(() => ({ auth: vi.fn(async () => null) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/auth", () => ({ auth: authMock.auth, signOut: vi.fn() }));

import {
  saveRegistrationCapAction,
  saveRegistrationLegalAction,
  setRegistrationSwitchAction,
} from "@/modules/platform/platform.actions";
import { saveRegistrationCap, saveRegistrationLegal, setRegistrationSwitch } from "@/modules/platform/platform.service";
import {
  assertRegistrationOpen,
  getRegistrationState,
  registrationPrerequisites,
  RegistrationClosedError,
} from "./registration.settings";

const hasApp = Boolean(process.env.DATABASE_URL_APP?.trim());
const admin = { id: `zinteg-${randomUUID()}`, email: "zinteg-registrazione@test.local", name: "Admin" } as unknown as PlatformAdminActor;
const REASON = "Apertura prevista per il lancio";
const ENV_KEYS = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"] as const;

let originalRow: Record<string, unknown>;
let originalTeamProvisional: boolean;
const originalEnv: Record<string, string | undefined> = {};

const settings = () => platformDb.platformSettings.findUniqueOrThrow({ where: { id: "platform" } });
const auditRows = (action: string) =>
  platformDb.platformAuditLog.findMany({ where: { action, actorUserId: admin.id }, orderBy: { createdAt: "asc" } });

async function resetBaseline() {
  process.env.SMTP_HOST = "smtp.test.local";
  process.env.SMTP_USER = "user";
  process.env.SMTP_PASSWORD = "pass";
  process.env.MAIL_FROM = "noreply@test.local";
  process.env.APP_URL = "https://app.test.local";
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: false } });
  await platformDb.platformSettings.update({
    where: { id: "platform" },
    data: {
      defaultPlanKey: "team",
      registrationOpen: false,
      registrationDailyCap: 20,
      termsUrl: "https://example.com/termini",
      termsVersion: "2026-10",
      privacyUrl: "https://example.com/privacy",
      privacyVersion: "2026-10",
    },
  });
}

beforeAll(async () => {
  originalRow = (await settings()) as unknown as Record<string, unknown>;
  originalTeamProvisional = (await platformDb.plan.findUniqueOrThrow({ where: { key: "team" } })).provisional;
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
});

beforeEach(resetBaseline);

afterEach(async () => {
  const { id, updatedAt, ...rest } = originalRow;
  void id;
  void updatedAt;
  await platformDb.platformSettings.update({ where: { id: "platform" }, data: rest as never });
  await platformDb.plan.update({ where: { key: "team" }, data: { provisional: originalTeamProvisional } });
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

afterAll(async () => {
  await disconnectDb();
}, 60_000);

type Kind = "email";

/** Ciascuna precondizione che puo' mancare, come la si toglie e per quali interruttori vale. */
const MISSING: [string, RegExp, () => Promise<void> | void, Kind[]][] = [
  ["posta non configurata", /posta/i, () => void delete process.env.SMTP_HOST, ["email"]],
  ["APP_URL assente", /APP_URL/, () => void delete process.env.APP_URL, ["email"]],
  ["APP_URL con http", /APP_URL/, () => void (process.env.APP_URL = "http://app.test.local"), ["email"]],
  ["APP_URL su localhost", /APP_URL/, () => void (process.env.APP_URL = "https://localhost:3000"), ["email"]],
  [
    "link dei termini scritto con http",
    /termini/i,
    async () => void (await platformDb.platformSettings.update({ where: { id: "platform" }, data: { termsUrl: "http://example.com/termini" } })),
    ["email"],
  ],
  [
    "link dei termini assente",
    /termini/i,
    async () => void (await platformDb.platformSettings.update({ where: { id: "platform" }, data: { termsUrl: null } })),
    ["email"],
  ],
  [
    "versione dell'informativa privacy assente",
    /privacy/i,
    async () => void (await platformDb.platformSettings.update({ where: { id: "platform" }, data: { privacyVersion: null } })),
    ["email"],
  ],
  [
    "fascia di prova provvisoria",
    /provvisori/i,
    async () => void (await platformDb.plan.update({ where: { key: "team" }, data: { provisional: true } })),
    ["email"],
  ],
  [
    "fascia di prova inesistente",
    /non esiste/i,
    async () => void (await platformDb.platformSettings.update({ where: { id: "platform" }, data: { defaultPlanKey: "non-esiste" } })),
    ["email"],
  ],
];

describe("registrationPrerequisites", () => {
  it("con tutto a posto l'elenco e' vuoto", async () => {
    expect(await registrationPrerequisites("email")).toEqual([]);
  });

  it.each(MISSING)("%s", async (_name, pattern, remove, kinds) => {
    await remove();
    for (const kind of ["email"] as const) {
      const list = await registrationPrerequisites(kind);
      if (kinds.includes(kind)) expect(list.join("|"), kind).toMatch(pattern);
      else expect(list, kind).toEqual([]);
    }
  });
});

describe("setRegistrationSwitch", () => {
  it.each(MISSING)("non accende con: %s", async (_name, _pattern, remove, kinds) => {
    await remove();
    const before = (await auditRows("registration.opened")).length;
    for (const kind of kinds) {
      await expect(setRegistrationSwitch(admin, kind, true, REASON)).rejects.toThrow(/non si può accendere/i);
    }
    const row = await settings();
    expect(row.registrationOpen).toBe(false);
    expect(await auditRows("registration.opened")).toHaveLength(before);
  });

  it("accende l'email con tutto a posto e scrive la riga con il motivo", async () => {
    await setRegistrationSwitch(admin, "email", true, REASON);
    expect((await settings()).registrationOpen).toBe(true);
    const rows = await auditRows("registration.opened");
    const last = rows[rows.length - 1]!;
    expect(last).toMatchObject({ reason: REASON, entityType: "PlatformSettings", entityId: "platform", actorEmail: admin.email });
    expect(JSON.stringify(last.after)).toContain('"registrationOpen":true');
    expect(JSON.stringify(last.before)).toContain('"registrationOpen":false');
  });

  it("spegne sempre, anche senza precondizioni, e scrive registration.closed", async () => {
    await setRegistrationSwitch(admin, "email", true, REASON);
    delete process.env.SMTP_HOST;
    delete process.env.APP_URL;
    await platformDb.plan.update({ where: { key: "team" }, data: { provisional: true } });
    const before = (await auditRows("registration.closed")).length;
    await setRegistrationSwitch(admin, "email", false, "Chiusura per manutenzione");
    const row = await settings();
    expect(row.registrationOpen).toBe(false);
    const rows = await auditRows("registration.closed");
    expect(rows).toHaveLength(before + 1);
    expect(rows[rows.length - 1]).toMatchObject({ reason: "Chiusura per manutenzione" });
  });

  it("il motivo e' obbligatorio, anche per spegnere", async () => {
    await expect(setRegistrationSwitch(admin, "email", true, "corto")).rejects.toThrow("almeno 10");
    await expect(setRegistrationSwitch(admin, "email", false, "")).rejects.toThrow("almeno 10");
    expect((await settings()).registrationOpen).toBe(false);
  });
});

describe("nessuna modifica, nessuna riga di registro", () => {
  it("accendere un interruttore gia' acceso e spegnerne uno gia' spento non scrive niente", async () => {
    await setRegistrationSwitch(admin, "email", true, REASON);
    const opened = (await auditRows("registration.opened")).length;
    const closed = (await auditRows("registration.closed")).length;
    await setRegistrationSwitch(admin, "email", true, REASON);
    await setRegistrationSwitch(admin, "email", true, REASON);
    expect(await auditRows("registration.opened")).toHaveLength(opened);
    expect(await auditRows("registration.closed")).toHaveLength(closed);
  });

  it("salvare gli stessi testi legali o lo stesso tetto non scrive niente", async () => {
    const legalRows = (await auditRows("registration.legal_changed")).length;
    const capRows = (await auditRows("registration.cap_changed")).length;
    await saveRegistrationLegal(
      admin,
      { termsUrl: "https://example.com/termini", termsVersion: "2026-10", privacyUrl: "https://example.com/privacy", privacyVersion: "2026-10" },
      REASON,
    );
    await saveRegistrationCap(admin, 20, REASON);
    expect(await auditRows("registration.legal_changed")).toHaveLength(legalRows);
    expect(await auditRows("registration.cap_changed")).toHaveLength(capRows);
  });
});

describe("assertRegistrationOpen", () => {
  it("con l'interruttore spento chiude, anche a precondizioni a posto", async () => {
    await expect(assertRegistrationOpen("email")).rejects.toBeInstanceOf(RegistrationClosedError);
  });

  it("aperto passa, e una precondizione che cade dopo l'accensione chiude da sola", async () => {
    await setRegistrationSwitch(admin, "email", true, REASON);
    await expect(assertRegistrationOpen("email")).resolves.toBeUndefined();

    const smtp = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    await expect(assertRegistrationOpen("email")).rejects.toBeInstanceOf(RegistrationClosedError);
    process.env.SMTP_HOST = smtp;
    await expect(assertRegistrationOpen("email")).resolves.toBeUndefined();

    await platformDb.plan.update({ where: { key: "team" }, data: { provisional: true } });
    await expect(assertRegistrationOpen("email")).rejects.toBeInstanceOf(RegistrationClosedError);
    await platformDb.plan.update({ where: { key: "team" }, data: { provisional: false } });
    await expect(assertRegistrationOpen("email")).resolves.toBeUndefined();
  });

  it("legge sempre dal database: lo spegnimento vale alla chiamata dopo", async () => {
    await setRegistrationSwitch(admin, "email", true, REASON);
    await expect(assertRegistrationOpen("email")).resolves.toBeUndefined();
    await setRegistrationSwitch(admin, "email", false, "Chiusura di emergenza");
    await expect(assertRegistrationOpen("email")).rejects.toBeInstanceOf(RegistrationClosedError);
  });

});

describe("getRegistrationState", () => {
  it("riporta interruttori, tetto e testi legali dal database", async () => {
    expect(await getRegistrationState()).toEqual({
      email: false,
      dailyCap: 20,
      terms: { url: "https://example.com/termini", version: "2026-10" },
      privacy: { url: "https://example.com/privacy", version: "2026-10" },
    });
    await platformDb.platformSettings.update({ where: { id: "platform" }, data: { termsVersion: null, registrationOpen: true } });
    expect(await getRegistrationState()).toMatchObject({ email: true, terms: null });
  });
});

describe("saveRegistrationLegal", () => {
  it("salva indirizzi e versioni e scrive registration.legal_changed", async () => {
    await saveRegistrationLegal(
      admin,
      { termsUrl: "https://example.com/t2", termsVersion: "2", privacyUrl: "https://example.com/p2", privacyVersion: "3" },
      "Nuovi testi approvati",
    );
    expect(await settings()).toMatchObject({ termsUrl: "https://example.com/t2", termsVersion: "2", privacyUrl: "https://example.com/p2", privacyVersion: "3" });
    const rows = await auditRows("registration.legal_changed");
    const last = rows[rows.length - 1]!;
    expect(last.reason).toBe("Nuovi testi approvati");
    expect(JSON.stringify(last.after)).toContain("https://example.com/t2");
    expect(JSON.stringify(last.before)).toContain("https://example.com/termini");
  });

  it("rifiuta http:// e indirizzi che non sono web", async () => {
    for (const url of ["http://example.com/t", "ftp://example.com/t", "javascript:alert(1)", "non un indirizzo"]) {
      await expect(
        saveRegistrationLegal(admin, { termsUrl: url, termsVersion: "1", privacyUrl: "https://example.com/p", privacyVersion: "1" }, REASON),
      ).rejects.toThrow();
    }
    expect((await settings()).termsUrl).toBe("https://example.com/termini");
  });

  it("l'indirizzo vuole la versione e la versione l'indirizzo", async () => {
    await expect(
      saveRegistrationLegal(admin, { termsUrl: "https://example.com/t", termsVersion: "", privacyUrl: "https://example.com/p", privacyVersion: "1" }, REASON),
    ).rejects.toThrow(/versione/i);
    await expect(
      saveRegistrationLegal(admin, { termsUrl: "", termsVersion: "1", privacyUrl: "https://example.com/p", privacyVersion: "1" }, REASON),
    ).rejects.toThrow(/indirizzo/i);
    expect((await settings()).termsVersion).toBe("2026-10");
  });

  it("tutti vuoti toglie i testi (e le precondizioni tornano a mancare)", async () => {
    await saveRegistrationLegal(admin, { termsUrl: "", termsVersion: "", privacyUrl: "", privacyVersion: "" }, REASON);
    expect(await settings()).toMatchObject({ termsUrl: null, termsVersion: null, privacyUrl: null, privacyVersion: null });
    expect((await registrationPrerequisites("email")).join("|")).toMatch(/termini/i);
  });
});

describe("saveRegistrationCap", () => {
  it("salva il tetto e scrive registration.cap_changed", async () => {
    await saveRegistrationCap(admin, 50, "Più richieste in arrivo");
    expect((await settings()).registrationDailyCap).toBe(50);
    const rows = await auditRows("registration.cap_changed");
    const last = rows[rows.length - 1]!;
    expect(last.reason).toBe("Più richieste in arrivo");
    expect(JSON.stringify(last.before)).toContain('"registrationDailyCap":20');
    expect(JSON.stringify(last.after)).toContain('"registrationDailyCap":50');
  });

  it("rifiuta zero, negativi, decimali e valori enormi", async () => {
    for (const cap of [0, -1, 1.5, 100000, Number.NaN]) {
      await expect(saveRegistrationCap(admin, cap, REASON)).rejects.toThrow();
    }
    expect((await settings()).registrationDailyCap).toBe(20);
  });
});

describe("azioni del pannello", () => {
  it("senza amministratore, o con una sessione senza secondo passaggio, rispondono 404 e non toccano niente", async () => {
    const form = new FormData();
    form.set("kind", "email");
    form.set("enabled", "true");
    form.set("reason", REASON);
    form.set("termsUrl", "https://example.com/zz");
    form.set("registrationDailyCap", "99");
    const notFoundLike = expect.objectContaining({ digest: expect.stringContaining("404") });
    await expect(setRegistrationSwitchAction({}, form)).rejects.toEqual(notFoundLike);
    await expect(saveRegistrationLegalAction({}, form)).rejects.toEqual(notFoundLike);
    await expect(saveRegistrationCapAction({}, form)).rejects.toEqual(notFoundLike);
    // Sessione presente ma senza il claim `mfa` (TOTP non superato): stesso 404.
    authMock.auth.mockResolvedValue({ user: { id: "u-senza-mfa" } } as never);
    try {
      await expect(setRegistrationSwitchAction({}, form)).rejects.toEqual(notFoundLike);
      await expect(saveRegistrationLegalAction({}, form)).rejects.toEqual(notFoundLike);
      await expect(saveRegistrationCapAction({}, form)).rejects.toEqual(notFoundLike);
    } finally {
      authMock.auth.mockResolvedValue(null as never);
    }
    expect(await settings()).toMatchObject({ registrationOpen: false, registrationDailyCap: 20, termsUrl: "https://example.com/termini" });
  });
});

describe.skipIf(!hasApp)("privilegi", () => {
  it("hub_app non puo' scrivere le colonne della registrazione", async () => {
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL_APP });
    await app.connect();
    try {
      await expect(app.query(`UPDATE "PlatformSettings" SET "registrationOpen" = true`)).rejects.toThrow(/permission denied/);
      await expect(app.query(`UPDATE "PlatformSettings" SET "registrationDailyCap" = 9999`)).rejects.toThrow(/permission denied/);
      await expect(app.query(`UPDATE "PlatformSettings" SET "termsUrl" = 'https://evil.example'`)).rejects.toThrow(/permission denied/);
      await expect(app.query(`SELECT "registrationOpen" FROM "PlatformSettings" LIMIT 1`)).resolves.toBeDefined();
    } finally {
      await app.end();
    }
  });
});
