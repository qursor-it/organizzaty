import { prisma } from "@/lib/db";
import type { ApiTokenData } from "./apitoken.types";

const select = {
  id: true,
  name: true,
  kind: true,
  lastUsedAt: true,
  expiresAt: true,
  createdAt: true,
  revokedAt: true,
} as const;

export async function create(data: {
  userId: string;
  name: string;
  tokenHash: string;
  kind?: string;
  expiresAt?: Date | null;
}): Promise<ApiTokenData> {
  return prisma.apiToken.create({ data, select });
}

export async function listForUser(userId: string): Promise<ApiTokenData[]> {
  return prisma.apiToken.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select,
  });
}

export async function findOwned(
  id: string,
  userId: string,
): Promise<ApiTokenData | null> {
  return prisma.apiToken.findFirst({ where: { id, userId }, select });
}

/**
 * Token di un canale specifico intestati a un utente (i token `mcp` del
 * service account, per la sezione impostazioni). Il filtro sul `kind` non è
 * cosmetico: i token API personali di quell'utente non devono comparire in una
 * tabella da cui si revoca.
 */
export async function listForUserKind(
  userId: string,
  kind: string,
): Promise<ApiTokenData[]> {
  return prisma.apiToken.findMany({
    where: { userId, kind },
    orderBy: { createdAt: "desc" },
    select,
  });
}

export async function findByKind(id: string, kind: string): Promise<ApiTokenData | null> {
  return prisma.apiToken.findFirst({ where: { id, kind }, select });
}

export async function revoke(id: string): Promise<void> {
  await prisma.apiToken.update({
    where: { id },
    data: { revokedAt: new Date() },
  });
}
