import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { parseBearer, resolveMcpTokenUser } from "@/lib/auth/api-token";
import { mcpMethodNotAllowed, respondToMcp } from "@/modules/mcp/mcp.service";

/**
 * Endpoint MCP del connettore Claude su Bearer (Streamable HTTP, stateless).
 *
 * Setup lato client: `claude mcp add --transport http hub <url>/api/mcp
 * --header "Authorization: Bearer hub_..."` — il Bearer è un ApiToken normale
 * (`kind: "api"`), risolto dallo stesso `getCurrentUser` di tutte le API
 * (docs/mcp.md). Per claude.ai c'è il secondo ingresso `/api/mcp/k/<token>`.
 *
 * Fuori da /api/v1 di proposito: qui il body è JSON-RPC del protocollo MCP,
 * non l'envelope { data }/{ error } dell'API applicativa — gli errori PRIMA
 * del protocollo (auth, kill switch, rate limit) usano comunque l'envelope.
 *
 * I cancelli e la delega al server vivono in `respondToMcp`, condivisa con
 * l'altro ingresso: qui resta solo il modo di risolvere l'attore.
 *
 * `runtime nodejs`: i tool passano da markdownToHtml (@tiptap/html/server).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Thunk e non valore: i cancelli che non dipendono dall'identità (edizione,
  // Origin) scattano PRIMA che si guardi il token.
  return respondToMcp(async () => {
    // Sessione o token `api`: la via di sempre.
    const actor = await getCurrentUser();
    if (actor) return actor;
    // Token `mcp` personale: vale qui e sull'URL del connettore, su
    // nient'altro. È la forma consigliata — l'audit nomina la persona che lo
    // ha emesso, e quel token non apre le /api/v1.
    return resolveMcpTokenUser(parseBearer(req.headers.get("authorization")));
  }, req);
}

export function GET() {
  return mcpMethodNotAllowed();
}

export function DELETE() {
  return mcpMethodNotAllowed();
}
