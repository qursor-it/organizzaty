import { describe, expect, it } from "vitest";
import { buildManifest, validateArchiveManifest } from "./export.manifest";

const base = {
  appVersion: "0.1.0",
  lastMigration: "20261008090100_notification_export_types",
  collation: { collate: "C", ctype: "en-US" },
  createdAt: new Date("2026-09-25T12:30:15.123Z"),
};

// Il manifest del trasloco come lo scrive il desktop (export.rs, manifest_del_trasloco).
const desktop = {
  format: 1,
  edition: "local-offline",
  appVersion: "0.1.0",
  lastMigration: "20260923100000_note_canvas",
  collation: { collate: "C", ctype: "en-US" },
  ownerId: "local-owner",
  createdAt: "2026-09-25T12:30:15Z",
};

describe("buildManifest", () => {
  it("ha le sette chiavi di un archivio locale e nessuna in piu'", () => {
    const m = buildManifest(base);
    expect(Object.keys(m).sort()).toEqual([
      "appVersion",
      "collation",
      "createdAt",
      "edition",
      "format",
      "lastMigration",
      "ownerId",
    ]);
    expect(m).toMatchObject({ format: 1, edition: "team", ownerId: "local-owner", createdAt: "2026-09-25T12:30:15Z" });
  });

  it("la data e' in UTC al secondo anche con un fuso diverso e senza decimali", () => {
    expect(buildManifest({ ...base, createdAt: new Date("2026-09-25T14:30:15+02:00") }).createdAt).toBe("2026-09-25T12:30:15Z");
    expect(buildManifest({ ...base, createdAt: new Date("2026-09-25T12:30:15.000Z") }).createdAt).toBe("2026-09-25T12:30:15Z");
  });
});

describe("validateArchiveManifest", () => {
  it("accetta il manifest locale e quello del cloud", () => {
    expect(validateArchiveManifest(desktop)).toMatchObject({ ok: true });
    const cloud = validateArchiveManifest(JSON.parse(JSON.stringify(buildManifest(base))));
    expect(cloud).toMatchObject({ ok: true, manifest: { edition: "team", ownerId: "local-owner" } });
  });

  it("accetta un desktop senza owner (ownerId null)", () => {
    expect(validateArchiveManifest({ ...desktop, ownerId: null })).toMatchObject({ ok: true, manifest: { ownerId: null } });
  });

  it("rifiuta format 2 e format mancante", () => {
    expect(validateArchiveManifest({ ...desktop, format: 2 })).toMatchObject({ ok: false, reason: expect.stringMatching(/formato/) });
    const senza = Object.fromEntries(Object.entries(desktop).filter(([k]) => k !== "format"));
    expect(validateArchiveManifest(senza)).toMatchObject({ ok: false, reason: expect.stringMatching(/format/) });
  });

  it("rifiuta chiavi in piu' e chiavi mancanti", () => {
    expect(validateArchiveManifest({ ...desktop, extra: 1 })).toMatchObject({ ok: false, reason: expect.stringMatching(/extra/) });
    const senza = Object.fromEntries(Object.entries(desktop).filter(([k]) => k !== "lastMigration"));
    expect(validateArchiveManifest(senza)).toMatchObject({ ok: false, reason: expect.stringMatching(/lastMigration/) });
    expect(validateArchiveManifest({ ...desktop, collation: { collate: "C" } })).toMatchObject({ ok: false });
    expect(validateArchiveManifest({ ...desktop, collation: { collate: "C", ctype: "x", altro: "y" } })).toMatchObject({ ok: false });
  });

  it("rifiuta una data non UTC, senza Z o inesistente", () => {
    for (const createdAt of ["2026-09-25T14:30:15+02:00", "2026-09-25T12:30:15", "2026-09-25", "2026-02-31T10:00:00Z", 1_700_000_000, null]) {
      expect(validateArchiveManifest({ ...desktop, createdAt })).toMatchObject({ ok: false });
    }
  });

  it("rifiuta un'edizione sconosciuta e valori che non sono un oggetto", () => {
    expect(validateArchiveManifest({ ...desktop, edition: "cloud" })).toMatchObject({ ok: false });
    for (const v of [null, "x", 3, [], undefined]) expect(validateArchiveManifest(v)).toMatchObject({ ok: false });
  });
});
