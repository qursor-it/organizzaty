import { z } from "zod";
import { TOKEN_KIND_API, TOKEN_KIND_MCP } from "@/lib/auth/api-token";

/**
 * Durata scelta dai bottoni del connettore: giorni, oppure "never" (nessuna
 * scadenza, scelta esplicita di chi emette: il token resta valido finché non
 * lo si revoca).
 */
export const expiresInDaysSchema = z.union([
  z.literal("never"),
  z.coerce.number().int().min(1).max(365),
]);

export const createTokenSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(120),
  expiresAt: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.date().optional(),
  ),
  /**
   * Dove varrà il token. `api` è il Bearer di sempre, valido su tutte le route
   * `/api/v1/*`; `mcp` vale SOLO sulla superficie del connettore. Un token
   * personale per Claude Code va emesso `mcp`: l'audit nomina chi lo ha
   * emesso, e quel token non diventa una chiave per fatture e pagamenti.
   */
  kind: z.enum([TOKEN_KIND_API, TOKEN_KIND_MCP]).default(TOKEN_KIND_API),
  /** Alternativa a `expiresAt` (bottone rapido del profilo): vince se presente. */
  expiresInDays: expiresInDaysSchema.optional(),
});

/** Durata di default di un token del connettore, quando non se ne indica una. */
export const MCP_TOKEN_DEFAULT_DAYS = 90;

export type CreateTokenInput = z.infer<typeof createTokenSchema>;

/**
 * Token del connettore MCP. Senza indicazione scade dopo il default: "senza
 * scadenza" va chiesto esplicitamente con "never" (il token vive dentro un URL).
 */
export const createMcpTokenSchema = z.object({
  name: z.string().trim().min(1, "Nome richiesto").max(120),
  expiresInDays: expiresInDaysSchema.default(MCP_TOKEN_DEFAULT_DAYS),
});

export type CreateMcpTokenInput = z.infer<typeof createMcpTokenSchema>;

/** Dati del token esposti (mai il tokenHash né il token in chiaro). */
export interface ApiTokenData {
  id: string;
  name: string;
  /** Canale del token: "api" (Bearer su /api/v1) o "mcp" (solo l'URL del connettore). */
  kind: string;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}
