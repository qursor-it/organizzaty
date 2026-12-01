import { hasModuleAccess, type AuthUser } from "@/lib/permissions";

/**
 * Permessi del connettore MCP (chiave modulo `mcp`).
 *
 * Come per l'agente in-app, la chiave governa l'accesso alla SUPERFICIE — un
 * client esterno (Claude Code, claude.ai) che legge e scrive sulla board — non
 * ai dati: quelli restano protetti dai permessi dei moduli sorgente dentro
 * ogni service chiamato dai tool (doppio cancello). Vedi
 * docs/epic/connettore-claude-mcp.md, Fase 2.
 */

/** Può connettersi al server MCP e usare i tool di sola lettura. */
export function canUseMcp(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "mcp", "read");
}

/** Riceve anche i tool di scrittura (import documenti, task, note, commenti). */
export function canMcpWrite(actor: AuthUser): boolean {
  return hasModuleAccess(actor, "mcp", "write");
}
