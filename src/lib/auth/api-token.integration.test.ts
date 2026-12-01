import { afterEach, describe, expect, it } from "vitest";
import { Role } from "@/generated/prisma/client";
import { platformDb } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import {
  generateApiToken,
  resolveApiUser,
  resolveMcpTokenUser,
  TOKEN_KIND_MCP,
} from "./api-token";

/**
 * La separazione fra i due canali di token è la difesa che regge la Fase 3 del
 * connettore (docs/epic/connettore-claude-mcp.md): un URL
 * `/api/mcp/k/<token>` trapelato deve dare i soli tool MCP, non una chiave per
 * tutte le route `/api/v1/*`. È una proprietà della COLONNA, quindi si prova
 * su un database vero: un unit test con Prisma finto proverebbe il mock.
 */

let userIds: string[] = [];

afterEach(async () => {
  await platformDb.apiToken.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  userIds = [];
});

async function utente() {
  const suffix = Math.random().toString(36).slice(2, 10);
  const user = await platformDb.user.create({
    data: {
      email: `token-${suffix}@test.local`,
      name: "Utente token",
      memberships: { create: { role: Role.member, organizationId: DEFAULT_ORGANIZATION_ID } },
      isActive: true,
    },
  });
  userIds.push(user.id);
  return user;
}

/** Emette un token del canale richiesto e restituisce il valore in chiaro. */
async function emetti(
  userId: string,
  kind: "api" | "mcp",
  over: { expiresAt?: Date | null } = {},
) {
  const { token, tokenHash } = generateApiToken(kind);
  await platformDb.apiToken.create({
    data: {
      userId,
      organizationId: DEFAULT_ORGANIZATION_ID,
      name: `token ${kind}`,
      tokenHash,
      kind,
      expiresAt:
        over.expiresAt === undefined
          ? kind === TOKEN_KIND_MCP
            ? new Date(Date.now() + 3_600_000)
            : null
          : over.expiresAt,
    },
  });
  return token;
}

describe("i due canali dei token non si aprono a vicenda", () => {
  it("un token api vale come Bearer e NON sull'URL del connettore", async () => {
    const user = await utente();
    const token = await emetti(user.id, "api");

    await expect(resolveApiUser(`Bearer ${token}`)).resolves.toMatchObject({ id: user.id });
    await expect(resolveMcpTokenUser(token)).resolves.toBeNull();
  });

  it("un token mcp vale sulla superficie del connettore e NON sulle /api/v1", async () => {
    const user = await utente();
    const token = await emetti(user.id, "mcp");

    // Stessa funzione per le due porte del connettore: l'URL e il Bearer di
    // /api/mcp. È ciò che rende possibile un token personale "solo Claude
    // Code" senza aprire l'API.
    await expect(resolveMcpTokenUser(token)).resolves.toMatchObject({ id: user.id });
    await expect(resolveApiUser(`Bearer ${token}`)).resolves.toBeNull();
  });

  it("un token mcp senza scadenza vale fino alla revoca (scelta esplicita di chi lo emette)", async () => {
    const user = await utente();
    const token = await emetti(user.id, "mcp", { expiresAt: null });
    await expect(resolveMcpTokenUser(token)).resolves.toMatchObject({ id: user.id });
  });

  it("un token mcp scaduto non vale", async () => {
    const user = await utente();
    const token = await emetti(user.id, "mcp", { expiresAt: new Date(Date.now() - 1000) });
    await expect(resolveMcpTokenUser(token)).resolves.toBeNull();
  });

  it("un token mcp revocato non vale", async () => {
    const user = await utente();
    const token = await emetti(user.id, "mcp");
    await platformDb.apiToken.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } });
    await expect(resolveMcpTokenUser(token)).resolves.toBeNull();
  });

  it("un utente disattivato non passa da nessuno dei due canali", async () => {
    const user = await utente();
    const mcp = await emetti(user.id, "mcp");
    const api = await emetti(user.id, "api");
    await platformDb.user.update({ where: { id: user.id }, data: { isActive: false } });

    await expect(resolveMcpTokenUser(mcp)).resolves.toBeNull();
    await expect(resolveApiUser(`Bearer ${api}`)).resolves.toBeNull();
  });
});
