import type { NextRequest } from "next/server";
import { resolveMcpTokenUser } from "@/lib/auth/api-token";
import { mcpMethodNotAllowed, respondToMcp } from "@/modules/mcp/mcp.service";

/**
 * Secondo ingresso MCP: il token sta nell'URL invece che in un header.
 *
 * Serve ai connettori custom di claude.ai e Claude Desktop, che non offrono un
 * modo di mandare un header arbitrario: si incolla
 * `https://board.qursor.dev/api/mcp/k/<token>` e basta. Stesso
 * `buildMcpServer(actor)`, stessi cancelli, stessi permessi dell'ingresso
 * Bearer — cambia solo come si risolve l'attore.
 *
 * Un credenziale dentro un URL è accettabile qui **solo** per la separazione
 * dei canali: `resolveMcpTokenUser` accetta esclusivamente i token
 * `kind: "mcp"`, che `resolveApiUser` rifiuta. Un URL trapelato (log di un
 * proxy, cronologia di un browser) dà i tool MCP col `moduleAccess` del
 * service account e nient'altro — non è una chiave per le 107 route di
 * `/api/v1/*`. Su quei token la scadenza è obbligatoria e la revoca è
 * immediata (docs/mcp.md, § Modello di sicurezza).
 *
 * Il token non compare mai nelle risposte, nemmeno negli errori: un token
 * inesistente, scaduto, revocato o di canale sbagliato è indistinguibile
 * dagli altri, ed è voluto.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  // Il token si legge solo se i cancelli che lo precedono lasciano passare:
  // fuori edizione non si tocca il database, e il 404 vale per chiunque.
  // L'interruttore dell'azienda viene dopo, con l'azienda dell'attore risolto.
  return respondToMcp(async () => resolveMcpTokenUser((await params).token), req);
}

export function GET() {
  return mcpMethodNotAllowed();
}

export function DELETE() {
  return mcpMethodNotAllowed();
}
