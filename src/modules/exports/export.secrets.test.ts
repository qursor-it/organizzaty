import type pg from "pg";
import { describe, expect, it } from "vitest";
import {
  assertSecretsClassified,
  classifyTextColumn,
  NOT_SECRET_COLUMNS,
  rewriteMode,
  SECRET_COLUMNS,
  SECRET_NAME,
  TEXT_COLUMN_KINDS,
  unclassifiedTextColumns,
} from "./export.rewrite";

/** Un client finto che risponde alla query del catalogo con le colonne date. */
function fakeCatalog(columns: string[]): pg.Client {
  return {
    query: async () => ({
      rows: columns.map((c) => {
        const [table_name, column_name] = c.split(".");
        return { table_name, column_name };
      }),
    }),
  } as unknown as pg.Client;
}

const registered = [...SECRET_COLUMNS.map((s) => `${s.table}.${s.column}`), ...Object.keys(NOT_SECRET_COLUMNS)];

describe("segreti classificati", () => {
  it("passa quando ogni colonna con un nome da segreto e' classificata", async () => {
    await expect(assertSecretsClassified(fakeCatalog(registered))).resolves.toBeUndefined();
  });

  it("fallisce e nomina una colonna da segreto non classificata", async () => {
    const client = fakeCatalog([...registered, "OrganizationSettings.openrouterKeyEncrypted"]);
    await expect(assertSecretsClassified(client)).rejects.toThrow(/OrganizationSettings\.openrouterKeyEncrypted/);
  });

  it("ogni voce ha un'azione valida e ogni eccezione ha un motivo", () => {
    for (const s of SECRET_COLUMNS) expect(["null", "blank", "token"]).toContain(s.action);
    for (const [k, why] of Object.entries(NOT_SECRET_COLUMNS)) {
      expect(why.trim().length, k).toBeGreaterThan(10);
      expect(SECRET_NAME.test(k.split(".")[1]), `${k} non somiglia a un segreto: toglila`).toBe(true);
    }
    const keys = SECRET_COLUMNS.map((s) => `${s.table}.${s.column}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(NOT_SECRET_COLUMNS[k], `${k} e' sia segreta sia no`).toBeUndefined();
  });
});

describe("forma dell'id e registro delle colonne", () => {
  it("distingue i cuid dalle parole", () => {
    expect(rewriteMode("cm9x1abcd2efgh3ijkl4mnop5")).toBe("substring");
    for (const id of ["local-owner", "default-organization", "former-cm9x1abcd2efgh3ijkl4mnop5", "admin", "c123"]) {
      expect(rewriteMode(id), id).toBe("structured");
    }
  });

  it("classifica per nome e tipo, e il registro esplicito vince", () => {
    expect(classifyTextColumn({ table: "Note", column: "authorId", shape: "scalar" })).toBe("id");
    expect(classifyTextColumn({ table: "Note", column: "allowedViewerIds", shape: "array" })).toBe("id");
    expect(classifyTextColumn({ table: "OrganizationSettings", column: "disabledModules", shape: "array" })).toBe("free");
    expect(classifyTextColumn({ table: "AuditLog", column: "after", shape: "jsonb" })).toBe("json");
    expect(classifyTextColumn({ table: "Note", column: "content", shape: "scalar" })).toBe("html");
    expect(classifyTextColumn({ table: "CollabDoc", column: "updatedBy", shape: "scalar" })).toBe("id");
    expect(classifyTextColumn({ table: "Note", column: "zzNuova", shape: "scalar" })).toBeNull();
    expect(unclassifiedTextColumns([{ table: "Note", column: "zzNuova", shape: "scalar" }])).toEqual(["Note.zzNuova"]);
    expect(Object.keys(TEXT_COLUMN_KINDS).length).toBeGreaterThan(100);
  });
});
