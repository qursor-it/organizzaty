import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORGANIZATION_MODELS } from "@/lib/db/organization-models";

/**
 * Guardia: l'esportazione non copia gli ex membri (utenti senza membership). Una tabella d'azienda con una chiave
 * esterna verso "User" romperebbe il ripristino dell'archivio quando l'utente citato e' un ex membro.
 * Le note sono sicure: Membership e UserModuleAccess non esistono senza membership, EmailAccount e' filtrata dalla privacy
 * (solo le caselle dell'esportatore, che e' membro). AuditLog.userId e' azzerato dal fixup di export.scratch.ts. Le altre colonne "chi ha fatto" sono chiavi libere, senza vincolo.
 */
const KNOWN = new Set(["AuditLog.userId", "EmailAccount.userId", "Membership.userId", "UserModuleAccess.userId"]);
const owner = new pg.Client({ connectionString: process.env.DATABASE_URL });

beforeAll(() => owner.connect());
afterAll(() => owner.end());

describe("chiavi esterne verso User nelle tabelle d'azienda", () => {
  it("sono solo quelle note", async () => {
    const { rows } = await owner.query<{ key: string }>(
      `SELECT DISTINCT cl.relname || '.' || a.attname AS key
         FROM pg_constraint c
         JOIN pg_class cl ON cl.oid = c.conrelid
         JOIN pg_class pl ON pl.oid = c.confrelid
         JOIN pg_namespace n ON n.oid = cl.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND n.nspname = 'public' AND pl.relname = 'User'
          AND cl.relname = ANY ($1)`,
      [[...ORGANIZATION_MODELS]],
    );
    const unknown = rows.map((r) => r.key).filter((k) => !KNOWN.has(k));
    expect(
      unknown,
      `FK verso "User" in una tabella d'azienda: ${unknown.join(", ")}. L'esportazione non copia gli ex membri, quindi il ripristino fallirebbe. ` +
        `Rendila nullable con un fixup in export.scratch.ts, oppure filtrala come EmailAccount, poi aggiungila a KNOWN.`,
    ).toEqual([]);
  });
});
