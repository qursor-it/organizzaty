import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { rateLimitReset } from "@/lib/rate-limit";
import { parseJsonResponse } from "@/tests/helpers/request";

vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/api-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/api-token")>()),
  resolveMcpTokenUser: vi.fn(),
}));
vi.mock("@/modules/settings/settings.service", () => ({ getSettings: vi.fn() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({
  getEntitlements: vi.fn().mockResolvedValue({ writable: true, state: "active", lockedSince: null }),
}));

import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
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

const senzaMcp = { ...conMcp, id: "u2", moduleAccess: {} };

function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://test/api/mcp", {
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
}

beforeEach(async () => {
  vi.clearAllMocks();
  await rateLimitReset("mcp:default-organization:s1");
  await rateLimitReset("mcp-org:default-organization");
  await rateLimitReset("mcp-auth:203.0.113.7");
  await rateLimitReset("mcp-auth:198.51.100.9");
  vi.stubEnv("FEATURE_MCP", "true");
  vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: null } as never);
  vi.mocked(resolveMcpTokenUser).mockResolvedValue(null);
});

/**
 * I cancelli PRIMA del protocollo: sono nostri, e l'ordine conta. Vivono in
 * `respondToMcp`, condivisa con l'ingresso a token nell'URL, e si provano qui
 * attraverso la route — per intero, senza mockare niente di ciò che è sotto
 * esame. Nemmeno il server MCP è finto: una richiesta che passa i cancelli
 * riceve una risposta JSON-RPC vera. Quel che NON si testa qui è il framing
 * del protocollo (è l'SDK — si verifica end-to-end, § Test dell'epic).
 */
describe("POST /api/mcp", () => {
  it("401 senza Bearer valido", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  // Fuori edizione l'endpoint non esiste per nessuno (vedi mcp.service.test.ts).
  // Spento nell'azienda del token, invece, vale la risposta di un token
  // inventato: l'interruttore è per azienda e si legge solo dopo il token, ma
  // chi ha un vecchio URL non deve poter capire se il token è ancora buono.
  it.each([
    ["un utente abilitato", () => conMcp],
    ["nessuna credenziale", () => null],
  ])("401 col connettore spento, con %s: indistinguibile da un token inventato", async (_caso, attore) => {
    vi.mocked(getCurrentUser).mockResolvedValue(attore());
    vi.mocked(getSettings).mockResolvedValue({ mcpEnabled: false } as never);
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(401);
    expect(body.error).toHaveProperty("code", "UNAUTHORIZED");
  });

  // Il bucket dei tool call ha per chiave l'attore, che quando l'autenticazione
  // fallisce non esiste: senza questo, ogni stringa inventata costerebbe una
  // query su ApiToken, gratis, da internet.
  it("429 dopo troppi tentativi di autenticazione falliti dallo stesso IP", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    for (let i = 0; i < 20; i += 1) {
      expect((await POST(request())).status).toBe(401);
    }
    expect((await POST(request())).status).toBe(429);
  });

  // Senza un IP attribuibile il tetto NON scatta, di proposito: una chiave
  // condivisa permetterebbe a uno sconosciuto di spegnere il connettore per
  // tutti sbagliando venti volte.
  it("senza X-Forwarded-For né X-Real-IP i fallimenti non si contano", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const senzaIp = () =>
      new NextRequest("http://test/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 25; i += 1) {
      expect((await POST(senzaIp())).status).toBe(401);
    }
    vi.mocked(getCurrentUser).mockResolvedValue(conMcp);
    expect((await POST(senzaIp())).status).toBe(200);
  });

  // Il primo hop di X-Forwarded-For lo scrive il client (nginx APPENDE l'IP
  // reale con $proxy_add_x_forwarded_for): contarlo renderebbe il tetto
  // aggirabile con un header diverso a ogni richiesta.
  it("il primo hop di X-Forwarded-For non conta: vale l'ultimo, aggiunto dal proxy", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const conFinto = (finto: string) =>
      new NextRequest("http://test/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          // Il client dichiara un IP diverso ogni volta; il proxy appende il vero.
          "x-forwarded-for": `${finto}, 198.51.100.9`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 20; i += 1) await POST(conFinto(`10.0.0.${i}`));
    expect((await POST(conFinto("10.0.9.9"))).status).toBe(429);
  });

  it("X-Real-IP vince su X-Forwarded-For: lo scrive il proxy, non il client", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const conRealIp = () =>
      new NextRequest("http://test/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "x-forwarded-for": "10.0.0.1",
          "x-real-ip": "198.51.100.9",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 20; i += 1) await POST(conRealIp());
    expect((await POST(conRealIp())).status).toBe(429);
  });

  it("un'autenticazione riuscita azzera i tentativi falliti", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    for (let i = 0; i < 19; i += 1) await POST(request());
    vi.mocked(getCurrentUser).mockResolvedValue(conMcp);
    expect((await POST(request())).status).toBe(200);
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
  });

  // Un token personale "solo connettore": non lo risolve getCurrentUser (che
  // rifiuta i token mcp), lo risolve il risolutore della superficie MCP. È
  // così che l'audit può nominare una persona invece del service account.
  it("accetta come Bearer anche un token del connettore", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    vi.mocked(resolveMcpTokenUser).mockResolvedValue(conMcp);
    const res = await POST(request({ authorization: "Bearer hub_mcp_personale" }));
    expect(resolveMcpTokenUser).toHaveBeenCalledWith("hub_mcp_personale");
    expect(res.status).toBe(200);
  });

  it("403 senza la chiave mcp sull'utente", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(senzaMcp);
    const { status, body } = await parseJsonResponse(await POST(request()));
    expect(status).toBe(403);
    expect(body.error).toHaveProperty("code", "FORBIDDEN");
  });

  it("403 se la richiesta porta un Origin: questo endpoint non è per il browser", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(conMcp);
    const { status } = await parseJsonResponse(
      await POST(request({ origin: "https://evil.test" })),
    );
    expect(status).toBe(403);
  });

  it("a cancelli aperti risponde il server MCP dell'attore", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(conMcp);
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"tools"');
  });

  it("429 oltre il rate limit, con Retry-After", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(conMcp);
    for (let i = 0; i < 120; i += 1) {
      expect((await POST(request())).status).toBe(200);
    }
    const res = await POST(request());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  }, 30_000);
});

describe("GET/DELETE /api/mcp", () => {
  it.each([
    ["GET", GET],
    ["DELETE", DELETE],
  ])("%s risponde 405: il transport è stateless, niente sessioni", (_verbo, handler) => {
    const res = handler();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });
});
