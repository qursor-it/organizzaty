import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";
import { rateLimitReset } from "@/lib/rate-limit";

vi.mock("@/modules/settings/settings.service", () => ({ getSettings: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({ getEntitlements: vi.fn() }));

import { currentOrganizationIdOrNull } from "@/lib/organization-context";
import { getSettings } from "@/modules/settings/settings.service";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { respondToMcp, type McpActor } from "./mcp.service";

const ORG_TOKEN = "org-del-token";

const attore: McpActor = {
  id: "s-mcp-test",
  role: Role.member,
  isActive: true,
  moduleAccess: { mcp: "write" },
  organizationId: ORG_TOKEN,
};

function request(): Request {
  return new Request("http://test/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-real-ip": "203.0.113.50",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: true } as never);
  vi.mocked(getEntitlements).mockResolvedValue({ writable: true, state: "active", lockedSince: null } as never);
  await rateLimitReset(`mcp:${ORG_TOKEN}:s-mcp-test`);
  await rateLimitReset(`mcp-org:${ORG_TOKEN}`);
  await rateLimitReset("mcp-auth:203.0.113.50");
});

/**
 * L'ordine dei cancelli: l'interruttore è un'impostazione dell'azienda, quindi
 * si legge solo dopo aver risolto il token, e spento si comporta come un token
 * che non esiste.
 */
describe("respondToMcp", () => {
  it("token sconosciuto: 401, senza leggere le impostazioni di nessuna azienda", async () => {
    const res = await respondToMcp(async () => null, request());
    expect(res.status).toBe(401);
    expect(getSettings).not.toHaveBeenCalled();
  });

  it("MCP spento nell'azienda del token: la stessa risposta del token sconosciuto", async () => {
    vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: false } as never);
    const spento = await respondToMcp(async () => attore, request());
    const sconosciuto = await respondToMcp(async () => null, request());
    expect(spento.status).toBe(401);
    expect(spento.status).toBe(sconosciuto.status);
    expect(await spento.text()).toBe(await sconosciuto.text());
  });

  it("l'interruttore si legge nell'azienda del token", async () => {
    let letta: string | null = null;
    vi.mocked(getSettings).mockImplementation(async () => {
      letta = await currentOrganizationIdOrNull();
      return { mcpEnabled: true } as never;
    });
    const res = await respondToMcp(async () => attore, request());
    expect(res.status).toBe(200);
    expect(letta).toBe(ORG_TOKEN);
  });

  it("acceso: la richiesta passa al server MCP", async () => {
    const res = await respondToMcp(async () => attore, request());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"tools"');
  });

  it("azienda bloccata: una chiamata a un tool riceve isError con il messaggio, non un 500", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: false, state: "locked", lockedSince: new Date("2026-10-01") } as never);
    const call = new Request("http://test/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-real-ip": "203.0.113.50" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_tasks", arguments: {} } }),
    });
    const res = await respondToMcp(async () => attore, call);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(7);
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toMatch(/prova è finita/);
  });

  it("azienda bloccata: l'elenco dei tool passa (nessun dato dell'azienda)", async () => {
    vi.mocked(getEntitlements).mockResolvedValue({ writable: false, state: "locked", lockedSince: null } as never);
    const res = await respondToMcp(async () => attore, request());
    expect(await res.clone().text()).not.toMatch(/prova è finita/);
  });
});
