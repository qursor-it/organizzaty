import { prisma } from "@/lib/db";
import { createNotificationsDeduped, type NotificationDelegate, type NotificationInsert } from "@/lib/notifications-core";
import type { NotificationData, NotificationListResult } from "./notification.types";
import { displayUserName } from "@/lib/user-name";

/**
 * Inserisce le righe date, saltando i destinatari con duplicato non letto
 * (vedi createNotificationsDeduped in src/lib/notifications-core.ts, logica
 * condivisa con il sidecar collab). Cast strutturale: `prisma.notification`
 * soddisfa `NotificationDelegate` (stesso pattern di `AnyDelegate` in
 * services/collab/hooks.ts).
 */
export async function insertMany(
  rows: NotificationInsert[],
  organizationId?: string,
): Promise<string[]> {
  return createNotificationsDeduped(
    prisma.notification as unknown as NotificationDelegate,
    rows,
    organizationId,
  );
}

/** Pagina di notifiche di un utente, più recenti prima, con nome attore risolto in batch. */
export async function listForUser(
  userId: string,
  opts: { unreadOnly?: boolean; page: number; pageSize: number },
): Promise<NotificationListResult> {
  const where = {
    userId,
    ...(opts.unreadOnly ? { readAt: null } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (opts.page - 1) * opts.pageSize,
      take: opts.pageSize,
    }),
    prisma.notification.count({ where }),
  ]);

  // Nomi attore in una sola query (il modello non ha relazione FK), stesso
  // pattern di comment.repository.listForEntity.
  const actorIds = [
    ...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x)),
  ];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(actors.map((u) => [u.id, u.name]));

  const items: NotificationData[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    actorId: r.actorId,
    actorName: r.actorId ? displayUserName(nameById.get(r.actorId)) : null,
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    readAt: r.readAt,
    createdAt: r.createdAt,
  }));

  return { items, total, page: opts.page, pageSize: opts.pageSize };
}

export async function countUnread(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

/**
 * Segna letta una notifica, scoped sul destinatario nel WHERE (non un
 * findFirst+update separato): un id di un altro utente o già letto
 * semplicemente non aggiorna nulla, senza rivelare se la riga esiste.
 * Ritorna true se una riga è stata effettivamente aggiornata.
 */
export async function markRead(userId: string, id: string): Promise<boolean> {
  const result = await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count > 0;
}

/** Segna lette tutte le notifiche non lette dell'utente. Ritorna il numero di righe aggiornate. */
export async function markAllRead(userId: string): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count;
}
