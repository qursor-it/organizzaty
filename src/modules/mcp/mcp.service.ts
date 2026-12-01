import { zodSchema } from "ai";
import {
  createMcpHandler,
  fromJsonSchema,
  McpServer,
} from "@modelcontextprotocol/server";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import { jsonError } from "@/lib/api";
import { OrganizationLockedError } from "@/lib/errors";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { rateLimit, rateLimitReset } from "@/lib/rate-limit";
import { getEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { getSettings } from "@/modules/settings/settings.service";
import { canUseMcp } from "./mcp.permissions";
import { buildMcpTools } from "./mcp.tools";

/**
 * Server MCP del connettore (endpoint /api/mcp): espone la superficie di
 * mcp.tools.ts a Claude Code e claude.ai via Streamable HTTP, stateless —
 * ogni richiesta autentica il Bearer, ricostruisce i tool per QUELL'attore e
 * risponde; nessuna sessione da tenere in memoria (regge i riavvii e le
 * istanze multiple senza sticky session).
 */

/**
 * Kill switch del connettore, deciso dalle impostazioni (Integrazioni →
 * Connettore Claude). La colonna è nullable: finché nessuno ha mai salvato il
 * toggle vale il fallback `FEATURE_MCP` dell'ambiente, così un'installazione
 * esistente non cambia comportamento da sola.
 *
 * È un'impostazione dell'azienda: si legge dentro il contesto dell'azienda del
 * token (vedi `respondToMcp`), e spento l'endpoint risponde come a un token
 * sconosciuto. Il secondo cancello è per-utente (chiave modulo `mcp`, mcp.permissions.ts).
 */
export async function isMcpEnabled(): Promise<boolean> {
  const settings = await getSettings();
  return settings.mcpEnabled ?? process.env.FEATURE_MCP === "true";
}

/**
 * Il confine MCP parla JSON Schema, non zod: l'SDK v2 dipende da zod 4,
 * mentre gli schemi dei tool sono zod 3: la conversione la fa `zodSchema()`
 * dell'AI SDK (pacchetto `ai`, tenuto solo per questo). La validazione vera
 * resta dentro `execute`, che rifà `.parse()` con lo schema zod 3.
 */
/**
 * Schemi di input già compilati, per contenuto. `fromJsonSchema` compila con Ajv, e Ajv tiene
 * in cache ogni schema compilato per identità dell'oggetto, senza mai svuotarla: con il
 * validatore globale di default ogni richiesta (server per-richiesta, schemi JSON nuovi)
 * lasciava ~100 validatori in memoria per sempre, ~640 KB a richiesta, fino all'OOM.
 * Qui si compila una volta per schema distinto, su un validatore nostro: superato il tetto
 * si buttano insieme mappa e validatore, così anche la cache di Ajv torna libera.
 */
const MAX_COMPILED_SCHEMAS = 1_000;
type McpInputSchema = ReturnType<typeof fromJsonSchema>;
let compiledSchemas = new Map<string, McpInputSchema>();
let schemaValidator = new AjvJsonSchemaValidator();

export function mcpInputSchema(schema: Parameters<typeof zodSchema>[0]): McpInputSchema {
  const json = zodSchema(schema).jsonSchema as Parameters<typeof fromJsonSchema>[0];
  const key = JSON.stringify(json);
  let compiled = compiledSchemas.get(key);
  if (!compiled) {
    if (compiledSchemas.size >= MAX_COMPILED_SCHEMAS) {
      compiledSchemas = new Map();
      schemaValidator = new AjvJsonSchemaValidator();
    }
    compiled = fromJsonSchema(json, schemaValidator);
    compiledSchemas.set(key, compiled);
  }
  return compiled;
}

function buildMcpServer(actor: AuthUser): McpServer {
  const server = new McpServer({ name: "hub", version: "1.0.0" });
  for (const def of buildMcpTools(actor)) {
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: mcpInputSchema(def.inputSchema),
      },
      async (input: unknown) => ({
        // Gli execute ritornano dati (o { errore } didattico): il testo del
        // content è la serializzazione, il client la rilegge come JSON.
        content: [{ type: "text" as const, text: JSON.stringify(await def.execute(input)) }],
      }),
    );
  }
  return server;
}

/**
 * Gestisce una richiesta MCP per l'attore dato. L'handler è per-richiesta
 * (il factory chiude sull'actor): niente stato condiviso tra utenti diversi.
 */
export async function handleMcpRequest(actor: AuthUser, request: Request): Promise<Response> {
  const handler = createMcpHandler(() => buildMcpServer(actor));
  // Niente close() esplicito: la Response può essere uno stream SSE che il
  // client consuma DOPO questo return — chiudere qui lo troncherebbe. Il
  // transport pulisce i propri timer al cancel dello stream (disconnessione
  // del client), e l'handler per-richiesta non tiene altro stato.
  return handler.fetch(request);
}

/** Tool call per finestra: protegge dal loop di un client impazzito, non da un token rubato. */
const RATE_LIMIT_CALLS = 120;
/** Il limite per azienda e' questo multiplo di quello per attore. Provvisorio, di protezione e non commerciale: cambia solo qui. */
const MCP_ORG_LIMIT_FACTOR = 3;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

/**
 * Tentativi di autenticazione falliti per IP. Il bucket dei tool call ha per
 * chiave l'attore, che per definizione non esiste quando l'autenticazione
 * fallisce: senza questo, chiunque su internet può far fare a HUB una query su
 * `ApiToken` per ogni stringa che gli viene in mente. Il token ha 192 bit di
 * entropia — non è il brute force il problema, è il carico gratuito.
 *
 * Si azzera al primo successo (stessa dottrina del throttle sul login): i
 * tentativi contano solo finché falliscono, quindi un client legittimo dietro
 * un IP condiviso non si autolimita.
 */
const AUTH_FAILURES = 20;

/**
 * IP del chiamante, `null` se non attribuibile.
 *
 * **`X-Real-IP` per primo, e il PRIMO hop di `X-Forwarded-For` mai.** nginx
 * imposta `X-Real-IP` con `proxy_set_header ... $remote_addr`, che SOSTITUISCE
 * quanto è arrivato dal client. `X-Forwarded-For` no: la direttiva canonica
 * `$proxy_add_x_forwarded_for` APPENDE l'indirizzo reale in coda a quello che
 * il client ha dichiarato — quindi il primo elemento lo scrive l'attaccante, e
 * un tetto basato su quello si aggira mandando un valore diverso a ogni
 * richiesta (misurato: 0 blocchi su 30 tentativi). L'ultimo elemento è quello
 * che ha aggiunto il nostro proxy, ed è l'unico di cui ci si possa fidare.
 *
 * Segue che il tetto vale quanto vale la configurazione del proxy: esposto
 * senza reverse proxy, HUB non ha modo di conoscere l'indirizzo del client
 * (un Route Handler non vede il socket) e i fallimenti non si contano.
 *
 * `null` e non un valore di comodo: senza un IP, una chiave condivisa
 * metterebbe tutti nello stesso secchio, e uno sconosciuto potrebbe spegnere il
 * connettore per tutti sbagliando venti volte. Fra "un estraneo consuma qualche
 * query" e "un estraneo stacca l'integrazione", il primo è il danno minore.
 */
function clientIp(req: Request): string | null {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const hops = req.headers.get("x-forwarded-for")?.split(",") ?? [];
  return hops.at(-1)?.trim() || null;
}

/** L'attore risolto da un ingresso MCP: l'azienda del token serve per leggere l'interruttore. */
export type McpActor = AuthUser & { organizationId: string };

/**
 * I cancelli del connettore, in un posto solo, più la delega al server MCP.
 *
 * Gli ingressi sono due — `/api/mcp` (Bearer, Claude Code) e
 * `/api/mcp/k/<token>` (URL, connettori custom di claude.ai) — e differiscono
 * SOLO per come risolvono l'attore. Da qui in poi devono comportarsi allo
 * stesso modo: due copie dell'ordine dei controlli sono esattamente il genere
 * di cosa che diverge al primo cambiamento, e qui divergere significa aprire
 * una porta che l'altra tiene chiusa.
 *
 * L'ordine conta:
 *  1. header `Origin` presente → 403. I client MCP legittimi non lo mandano,
 *     un browser sì: è la difesa contro il DNS-rebinding, e questo endpoint
 *     non è per il browser;
 *  2. tetto ai fallimenti di autenticazione per IP;
 *  3. attore assente → 401 (token mancante, di canale sbagliato, scaduto o
 *     revocato: da fuori sono indistinguibili, ed è voluto);
 *  4. da qui si lavora nell'azienda del token: connettore spento in
 *     quell'azienda → lo STESSO 401 del punto 3;
 *  5. chiave modulo `mcp` mancante → 403;
 *  6. rate limit per attore.
 *
  * Gli errori PRIMA del protocollo usano l'envelope { error } dell'API: chi
 * sbaglia il setup deve leggere un messaggio, non un JSON-RPC malformato.
 */
export async function respondToMcp(
  resolveActor: () => Promise<McpActor | null>,
  req: Request,
): Promise<Response> {
  // Prima dell'attore: è una richiesta della forma sbagliata, non
  // di qualcuno di sbagliato, e non deve costare una query.
  if (req.headers.get("origin")) {
    return jsonError("FORBIDDEN", "Origin non consentita", 403);
  }

  const ip = clientIp(req);
  const failureKey = ip ? `mcp-auth:${ip}` : null;
  if (failureKey && !(await rateLimit(failureKey, AUTH_FAILURES, RATE_LIMIT_WINDOW_MS)).ok) {
    return tooManyRequests("Troppi tentativi di autenticazione falliti.", RATE_LIMIT_WINDOW_MS);
  }

  const risolto = await resolveActor();
  if (!risolto) return jsonError("UNAUTHORIZED", "Autenticazione richiesta", 401);
  if (failureKey) await rateLimitReset(failureKey);

  // L'interruttore è un'impostazione dell'azienda, quindi si può leggere solo
  // dopo che il token ha detto di quale azienda è. Per questo non è più il
  // primo cancello. Lo scopo di prima resta: con il connettore spento, chi ha
  // in mano un vecchio URL non deve poter capire se il token vale ancora, e
  // per questo spento in quell'azienda risponde con lo stesso 401 di un token
  // inesistente (non 404, che un token inventato non prenderebbe mai). Il
  // resto della richiesta gira nello stesso contesto d'azienda.
  return withOrganization(risolto.organizationId, () => respondInOrganization(risolto, req));
}

async function respondInOrganization(risolto: McpActor, req: Request): Promise<Response> {
  if (!(await isMcpEnabled())) return jsonError("UNAUTHORIZED", "Autenticazione richiesta", 401);

  // Il canale lo decide la porta, non il token: lo stesso Bearer vale su
  // /api/v1 (dove `via` resta "api") e qui. Quel che finisce nell'audit deve
  // dire da dove è arrivata la scrittura, altrimenti "chi" da solo non
  // distingue una modifica fatta a mano da una fatta da un agente.
  const actor: AuthUser = { ...risolto, via: "mcp" };

  if (!canUseMcp(actor)) {
    return jsonError("FORBIDDEN", "Il tuo utente non ha accesso al connettore MCP", 403);
  }

  // Azienda bloccata: una chiamata a un tool riceve l'errore nel formato del connettore
  // (`isError` e il messaggio), non un 500. Il resto del protocollo (initialize, elenco dei tool) passa.
  const blocked = await lockedToolCallResponse(risolto.organizationId, req);
  if (blocked) return blocked;

  // Un limite per attore e uno per azienda: il secondo protegge la piattaforma da un'azienda
  // sola che spalma le chiamate su molti utenti. Il moltiplicatore e' di protezione, non
  // commerciale e provvisorio: una costante unica (MCP_ORG_LIMIT_FACTOR).
  const actorLimit = await rateLimit(
    `mcp:${risolto.organizationId}:${actor.id}`,
    RATE_LIMIT_CALLS,
    RATE_LIMIT_WINDOW_MS,
  );
  // Il bucket dell'azienda si consuma solo se l'attore ha ancora posto.
  const limit = actorLimit.ok
    ? await rateLimit(`mcp-org:${risolto.organizationId}`, RATE_LIMIT_CALLS * MCP_ORG_LIMIT_FACTOR, RATE_LIMIT_WINDOW_MS)
    : actorLimit;
  if (!limit.ok) {
    return tooManyRequests(
      "Troppe richieste al connettore: riprova tra qualche minuto.",
      limit.retryAfterMs,
    );
  }

  return handleMcpRequest(actor, req);
}

async function lockedToolCallResponse(organizationId: string, req: Request): Promise<Response | null> {
  const entitlements = await getEntitlements(organizationId);
  if (entitlements.writable) return null;
  let body: unknown;
  try {
    body = await req.clone().json();
  } catch {
    return null;
  }
  const calls = (Array.isArray(body) ? body : [body]).filter(
    (m): m is { id?: string | number | null; method: string } =>
      typeof m === "object" && m !== null && (m as { method?: unknown }).method === "tools/call",
  );
  if (calls.length === 0) return null;
  const error = new OrganizationLockedError(
    entitlements.state as "locked" | "suspended" | "deleting",
    entitlements.lockedSince,
  );
  const answers = calls.map((m) => ({
    jsonrpc: "2.0" as const,
    id: m.id ?? null,
    result: { isError: true, content: [{ type: "text" as const, text: error.message }] },
  }));
  return Response.json(Array.isArray(body) ? answers : answers[0]);
}

function tooManyRequests(message: string, retryAfterMs: number): Response {
  return Response.json(
    { error: { code: "CONFLICT", message, details: {} } },
    {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) },
    },
  );
}

/**
 * Stateless: nessuno stream server→client fuori richiesta e nessuna sessione da
 * chiudere. GET/DELETE fanno parte del transport Streamable HTTP con sessioni;
 * qui rispondono 405 così un client capisce subito la modalità.
 */
export function mcpMethodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
