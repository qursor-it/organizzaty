import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { rateLimitReset } from "@/lib/rate-limit";
import { parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth/api-token", () => ({ resolveMcpTokenUser: vi.fn() }));
vi.mock("@/modules/settings/settings.service", () => ({ getSettings: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({
  getEntitlements: vi.fn().mockResolvedValue({ writable: true, state: "active", lockedSince: null }),
}));

import { NextRequest } from "next/server";
import { resolveMcpTokenUser } from "@/lib/auth/api-token";
import { getSettings } from "@/modules/settings/settings.service";
import { DELETE, GET, POST } from "./route";

const conMcp = {
  id: "s1",
  name: "Claude (connettore)",
  email: "claude@qursor.it",
  role: Role.member,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: { mcp: "write" as const },
};

function chiamata(token: string, headers: Record<string, string> = {}) {
  const req = new NextRequest(`http://test/api/mcp/k/${token}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      // Senza un IP attribuibile il throttle sui fallimenti non scatta
      // (fallisce aperti apposta): i test lo provano con un IP vero.
      "x-real-ip": "203.0.113.7",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await rateLimitReset("mcp:default-organization:s1");
  await rateLimitReset("mcp-org:default-organization");
  await rateLimitReset("mcp-auth:203.0.113.7");
  vi.stubEnv("FEATURE_MCP", "true");
  vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: null } as never);
});

/**
 * L'ingresso a token nell'URL per i connettori custom di claude.ai. I cancelli
 * sono gli stessi dell'ingresso Bearer (stessa `respondToMcp`, provata di là):
 * qui conta che l'attore arrivi dal SOLO risolutore dei token `mcp`.
 */
describe("POST /api/mcp/k/[token]", () => {
  it("risolve l'attore col token del path, non con l'header", async () => {
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(conMcp);
    const res = await chiamata("hub_mcp_abc");
    expect(resolveMcpTokenUser).toHaveBeenCalledWith("hub_mcp_abc");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"tools"');
  });

  // Token inesistente, scaduto, revocato o di canale "api": il risolutore
  // ritorna null in tutti i casi, e da fuori sono indistinguibili.
  it("401 quando il token dell'URL non risolve nessuno", async () => {
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(null);
    const { status, body } = await parseJsonResponse(await chiamata("hub_qualsiasi"));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  it("il token non compare nella risposta d'errore", async () => {
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(null);
    const res = await chiamata("hub_mcp_segretissimo");
    expect(await res.text()).not.toContain("segretissimo");
  });

  // A connettore spento nell'azienda del token, un token valido e uno
  // inventato devono ricevere la STESSA risposta: altrimenti l'URL resta un
  // oracolo che dice se il token è ancora buono, su una porta che
  // l'amministratore crede chiusa. L'interruttore è per azienda, quindi si può
  // leggere solo dopo aver risolto il token.
  it("401 col connettore spento, uguale a quello di un token inventato", async () => {
    vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: false } as never);
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(conMcp);
    const valido = await parseJsonResponse(await chiamata("hub_mcp_abc"));
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(null);
    const inventato = await parseJsonResponse(await chiamata("hub_mcp_inventato"));
    expect(valido.status).toBe(401);
    expect(valido).toEqual(inventato);
  });
});

describe("GET/DELETE /api/mcp/k/[token]", () => {
  it.each([
    ["GET", GET],
    ["DELETE", DELETE],
  ])("%s risponde 405", (_verbo, handler) => {
    expect(handler().status).toBe(405);
  });
});
