/**
 * Logica core delle notifiche in-app, framework-free (niente import
 * concreto di next/react/prisma): condivisa tra l'app (notification.repository.ts,
 * `prisma.notification`) e il sidecar collab (services/collab/hooks.ts, il
 * suo Prisma client), tramite un delegate strutturale minimale
 * (`NotificationDelegate`) — stesso pattern di `AnyDelegate` in
 * services/collab/hooks.ts.
 */

/** Riga da inserire in Notification (vedi prisma/schema.prisma). */
export interface NotificationInsert {
  userId: string;
  type: string;
  actorId: string | null;
  title: string;
  snippet?: string | null;
  url: string;
  entityType: string;
  entityId: string;
  /**
   * Solo per chi non ha un'azienda nel contesto (il sidecar collab, con il suo
   * client senza estensione). L'app non lo imposta: ci pensa il default con il
   * contesto.
   */
  organizationId?: string;
}

/**
 * Delegate strutturale minimale sul model Notification: solo le firme
 * effettivamente usate da `createNotificationsDeduped`. L'app passa
 * `prisma.notification`, il sidecar il proprio Prisma client — entrambi via
 * cast (`as unknown as NotificationDelegate`), come `AnyDelegate` in
 * services/collab/hooks.ts.
 */
export interface NotificationDelegate {
  findMany(args: {
    where: { userId: { in: string[] }; readAt: null; organizationId?: string };
    select: { userId: true; type: true; entityType: true; entityId: true };
  }): Promise<Array<{ userId: string; type: string; entityType: string; entityId: string }>>;
  createMany(args: { data: NotificationInsert[] }): Promise<{ count: number }>;
}

/**
 * Chiave di dedup: stesso destinatario + stessa tripla (type, entityType,
 * entityId). Delimitatore `|` (carattere visibile, mai presente in
 * cuid/enum/id applicativi) — NON un byte NUL: un NUL letterale nel
 * sorgente fa classificare l'intero file come binario da git (diff/blame/
 * PR viewer mostrerebbero "Binary files differ" invece del sorgente).
 */
function dedupKey(userId: string, type: string, entityType: string, entityId: string): string {
  return `${userId}|${type}|${entityType}|${entityId}`;
}

/**
 * Inserisce le righe date, saltando i destinatari che hanno già una
 * notifica NON letta identica (stessa `userId` + `type` + `entityType` +
 * `entityId`). Dedup applicativo, nessun vincolo unique a DB (vedi
 * decisione architetturale nel piano): un raro duplicato residuo sotto
 * race condition è benigno.
 *
 * `organizationId` facoltativo: se c'è, va in ogni riga creata e il dedup guarda
 * solo le notifiche di quell'azienda (lo stesso utente può stare in due aziende).
 * L'app non lo passa: l'azienda viene dal contesto, via estensione di Prisma.
 *
 * Ritorna gli userId per cui è stata effettivamente inserita una riga
 * (unici — usato dal chiamante per pubblicare il bump SSE una volta per
 * destinatario, vedi notification.service.ts `notifyUsers`).
 */
export async function createNotificationsDeduped(
  delegate: NotificationDelegate,
  rows: NotificationInsert[],
  organizationId?: string,
): Promise<string[]> {
  if (rows.length === 0) return [];

  const userIds = [...new Set(rows.map((r) => r.userId))];
  const existing = await delegate.findMany({
    where: {
      userId: { in: userIds },
      readAt: null,
      ...(organizationId ? { organizationId } : {}),
    },
    select: { userId: true, type: true, entityType: true, entityId: true },
  });
  const existingKeys = new Set(
    existing.map((e) => dedupKey(e.userId, e.type, e.entityType, e.entityId)),
  );

  const toInsert: NotificationInsert[] = [];
  const seenInBatch = new Set<string>();
  for (const r of rows) {
    const key = dedupKey(r.userId, r.type, r.entityType, r.entityId);
    if (existingKeys.has(key) || seenInBatch.has(key)) continue;
    seenInBatch.add(key);
    toInsert.push(organizationId ? { ...r, organizationId } : r);
  }

  if (toInsert.length === 0) return [];

  await delegate.createMany({ data: toInsert });
  return [...new Set(toInsert.map((r) => r.userId))];
}

/** Un utente che ha editato un documento, con il timestamp dell'ultimo edit. */
export interface RecentEditorEntry {
  userId: string;
  name: string;
  at: number;
}

/**
 * Editor "recenti" entro la finestra data: base dell'attribuzione delle
 * mention collaborative. Serve perché lo store del sidecar è debounced
 * (2s, max 10s) mentre l'awareness "editing" del client scade prima
 * (1.5s di inattività): al momento del diff chi ha appena scritto non
 * risulta più "editing" — ma è ancora l'autore della mention. La finestra
 * del chiamante deve coprire il maxDebounce con margine.
 */
export function selectRecentEditors(
  entries: RecentEditorEntry[],
  windowMs: number,
  now: number,
): Array<{ userId: string; name: string }> {
  return entries
    .filter((e) => now - e.at <= windowMs)
    .map(({ userId, name }) => ({ userId, name }));
}

/** Input per costruire le righe di notifica di una mention collaborativa. */
export interface BuildMentionNotificationsInput {
  /** Id utente delle mention aggiunte (vedi diffMentionIds in mentions.ts). */
  added: string[];
  /** Utenti attualmente in stato "editing" sul documento (dalla presence). */
  editingUserIds: string[];
  editingUserNames: Record<string, string>;
  entityType: string;
  entityId: string;
  label: string;
  url: string;
}

/**
 * Costruisce le righe di notifica per mention collaborative (campi
 * rich-text con più editor potenziali, niente autore univoco come per un
 * commento): l'attribuzione è possibile solo se un UNICO utente risulta
 * "editing" sul documento nel momento del diff — altrimenti la mention
 * resta non attribuita. Self-mention (l'unico editor che menziona se
 * stesso) esclusa dai destinatari.
 */
export function buildMentionNotifications(
  input: BuildMentionNotificationsInput,
): NotificationInsert[] {
  const { added, editingUserIds, editingUserNames, entityType, entityId, label, url } = input;

  const uniqueEditors = [...new Set(editingUserIds)];
  const singleEditorId = uniqueEditors.length === 1 ? uniqueEditors[0] : null;
  const singleEditorName = singleEditorId ? (editingUserNames[singleEditorId] ?? null) : null;
  const attributed = singleEditorId !== null && singleEditorName !== null;

  const title = attributed
    ? `«${singleEditorName}» ti ha menzionato in «${label}»`
    : `Sei stato menzionato in «${label}»`;
  const actorId = attributed ? singleEditorId : null;

  const recipients = [...new Set(added)].filter((userId) => userId !== singleEditorId);

  return recipients.map((userId) => ({
    userId,
    type: "mention",
    actorId,
    title,
    url,
    entityType,
    entityId,
  }));
}
