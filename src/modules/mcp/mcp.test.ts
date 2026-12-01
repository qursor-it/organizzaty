import { describe, expect, it, vi } from "vitest";
import { zodSchema } from "ai";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { buildAgentTools } from "@/modules/mcp/tools/agent.tools";

vi.mock("@/modules/settings/settings.service");
vi.mock("@/modules/users/user.service");

import { getSettings } from "@/modules/settings/settings.service";
import { loadLoginUser } from "@/modules/users/user.service";
import { canMcpWrite, canUseMcp } from "./mcp.permissions";
import { isMcpEnabled, mcpInputSchema } from "./mcp.service";
import {
  buildMcpTools,
  MCP_ONLY_TOOL_NAMES,
  MCP_REGISTRY_TOOL_NAMES,
} from "./mcp.tools";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const memberRead: AuthUser = {
  id: "m1",
  role: Role.member,
  isActive: true,
  moduleAccess: { mcp: "read", tasks: "write", notes: "write" },
};

/**
 * Test anti-deriva: la superficie MCP è una selezione del registro dei tool,
 * e queste proprietà devono rompersi QUI (in CI) e non in produzione quando
 * il registro cambia.
 */
describe("superficie MCP", () => {
  it("l'allowlist è un sottoinsieme dei nomi del registro (un rename rompe qui)", () => {
    const registry = new Set(buildAgentTools(owner, { canWrite: true }).map((t) => t.name));
    for (const name of MCP_REGISTRY_TOOL_NAMES) {
      expect(registry, `"${name}" non esiste più nel registro`).toContain(name);
    }
  });

  it("parità col registro: ogni tool è nell'allowlist (una dimenticanza rompe qui)", () => {
    // Politica decisa dall'utente (09/2026): la superficie MCP è l'intero
    // registro — vedi commento in mcp.tools.ts.
    const allowed = new Set<string>(MCP_REGISTRY_TOOL_NAMES);
    for (const t of buildAgentTools(owner, { canWrite: true })) {
      expect(allowed, `"${t.name}" manca dall'allowlist MCP`).toContain(t.name);
    }
  });


  it("gli schemi si compilano una volta per contenuto, non a ogni richiesta (leak di Ajv)", () => {
    const first = buildMcpTools(owner).map((def) => mcpInputSchema(def.inputSchema));
    const second = buildMcpTools(owner).map((def) => mcpInputSchema(def.inputSchema));
    second.forEach((schema, i) => expect(schema).toBe(first[i]));
  });

  it("ogni schema converte in un JSON Schema type object (il confine MCP parla JSON Schema)", () => {
    for (const def of buildMcpTools(owner)) {
      const json = zodSchema(def.inputSchema).jsonSchema as { type?: string };
      expect(json.type, `schema di "${def.name}" non convertibile`).toBe("object");
    }
  });

  /**
   * Il JSON Schema al confine è il PRIMO cancello (l'SDK v2 rifiuta da sé un
   * input che non lo rispetta), ma non l'unico né il più fine: non esprime le
   * regole di dominio (i `superRefine` del contratto: key uniche, existingCode
   * unici, "nota o task"). Quelle le tiene il `.parse()` zod-3 dentro
   * `execute`, e questo test verifica che ci sia — se un tool smettesse di
   * fare il parse, un payload che passa lo schema scenderebbe fino al
   * repository invece di tornare indietro come errore leggibile.
   */
  it.each(["importa_documento", "crea_task"])(
    "%s valida dentro execute: un input malformato torna { errore: VALIDATION_ERROR }",
    async (name) => {
      const def = buildMcpTools(owner).find((t) => t.name === name);
      expect(def, `"${name}" non è esposto su MCP`).toBeDefined();
      await expect(def!.execute({ campoInesistente: true })).resolves.toEqual({
        errore: expect.stringContaining("VALIDATION_ERROR"),
      });
    },
  );

  it("senza il gate di scrittura mcp non arrivano tool write (chiave mcp, non agent)", () => {
    const tools = buildMcpTools(memberRead);
    expect(tools.map((t) => t.kind)).not.toContain("write");
    expect(tools.map((t) => t.name)).not.toContain("importa_documento");
    // I tool MCP-only di lettura restano disponibili anche in read-only.
    for (const name of MCP_ONLY_TOOL_NAMES.filter((n) => n !== "importa_documento")) {
      expect(tools.map((t) => t.name)).toContain(name);
    }
  });
});

describe("permessi mcp", () => {
  it.each([
    ["owner bypassa", owner, true, true],
    ["member con mcp:read legge ma non scrive", memberRead, true, false],
    [
      "member senza la chiave non entra",
      { id: "m2", role: Role.member, isActive: true, moduleAccess: {} } as AuthUser,
      false,
      false,
    ],
  ])("%s", (_caso, actor, use, write) => {
    expect(canUseMcp(actor)).toBe(use);
    expect(canMcpWrite(actor)).toBe(write);
  });
});

/**
 * Kill switch: la colonna decide, e finché non è mai stata salvata (null)
 * vale il fallback d'ambiente. È l'unica cosa della sezione impostazioni che
 * valga un test (niente assert su copy o markup — regola 4).
 */
describe("isMcpEnabled", () => {
  it.each([
    ["il toggle salvato vince sull'env", true, "false", true],
    ["anche quando lo spegne", false, "true", false],
    ["mai salvato (null): vale FEATURE_MCP", null, "true", true],
    ["mai salvato, con l'env spento", null, "false", false],
  ])("%s", async (_caso, mcpEnabled, env, atteso) => {
    vi.mocked(getSettings).mockResolvedValue({ mcpEnabled } as never);
    vi.stubEnv("FEATURE_MCP", env);
    expect(await isMcpEnabled()).toBe(atteso);
  });
});

describe("whoami", () => {
  it("risponde con l'account del token, non con quello condiviso", async () => {
    vi.mocked(loadLoginUser).mockResolvedValue({
      id: memberRead.id, name: "Marta", email: "marta@example.com", role: Role.member,
      organizationId: "org1", isActive: true,
    } as never);
    const def = buildMcpTools(memberRead).find((t) => t.name === "whoami")!;

    await expect(def.execute({})).resolves.toEqual({
      id: memberRead.id,
      nome: "Marta",
      email: "marta@example.com",
      ruolo: Role.member,
      serviceAccount: false,
      scrittura: false,
    });
  });
});
