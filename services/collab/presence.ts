import type { PresenceSnapshot, PresenceState, ViewerPresence } from "@/lib/collab/presence-types";
import { selectRecentEditors, type RecentEditorEntry } from "@/lib/notifications-core";

/**
 * Store di presenza in-memory del sidecar (Fase 3: chi ha aperto un
 * documento collaborativo in questo momento, e se lo sta modificando o solo
 * visualizzando).
 *
 * Vive interamente in memoria di processo — coerente con l'architettura
 * "single-container" del progetto (niente Redis/DB dedicato): si perde ai
 * riavvii del sidecar e si ricostruisce da sola man mano che i client si
 * ricollegano (onAuthenticate → connected rialimenta lo store). Non è quindi
 * la fonte di verità di nulla di persistente, solo un'istantanea "chi c'è
 * adesso" consumata dall'app via `GET /presence` (vedi hooks.ts/index.ts).
 *
 * Chiave esterna: docName (== Yjs room, vedi registry.ts). Chiave interna:
 * connectionId — usiamo il `socketId` che Hocuspocus assegna ad ogni
 * WebSocket (stabile per tutta la vita della connessione, esposto in
 * onAuthenticate/connected/onDisconnect) — così più tab dello stesso utente
 * sulla stessa stanza restano entry separate finché non viene costruito lo
 * snapshot (getSnapshot le deduplica per userId).
 */

const presenceByDoc = new Map<string, Map<string, ViewerPresence>>();

/**
 * Ultimo edit per documento e utente (timestamp ms), per l'attribuzione
 * delle mention collaborative: lo store è debounced (2s/10s) mentre
 * l'awareness "editing" scade dopo 1.5s di inattività, quindi al momento
 * del diff chi ha appena scritto non risulta più "editing" — questo store
 * ricorda CHI ha editato di recente (nome incluso: l'utente potrebbe aver
 * già chiuso la tab quando il debounce scatta). Ripulito con la stanza
 * (clearPresence/afterUnloadDocument), NON alla disconnessione della
 * singola tab: un edit-e-chiudi deve restare attribuibile.
 */
const recentEditorsByDoc = new Map<string, Map<string, { name: string; at: number }>>();

/** Azienda di ogni stanza (dal ticket di chi si è connesso): la presenza non esce dall'azienda. */
const organizationByDoc = new Map<string, string>();

/** Registra una nuova connessione (tab) come "viewing" su un documento. */
export function addPresence(
  docName: string,
  connId: string,
  viewer: ViewerPresence,
  organizationId: string,
): void {
  organizationByDoc.set(docName, organizationId);
  let room = presenceByDoc.get(docName);
  if (!room) {
    room = new Map();
    presenceByDoc.set(docName, room);
  }
  room.set(connId, viewer);
}

/** Rimuove una connessione (disconnessione di una tab) da un documento. */
export function removePresence(docName: string, connId: string): void {
  const room = presenceByDoc.get(docName);
  if (!room) return;
  room.delete(connId);
  if (room.size === 0) {
    presenceByDoc.delete(docName);
    organizationByDoc.delete(docName);
  }
}

/**
 * Aggiorna lo stato (viewing/editing) di una connessione già tracciata.
 * No-op se la connessione non è (più) presente: difensivo contro update di
 * awareness arrivati dopo una disconnessione già processata.
 */
export function setPresenceState(docName: string, connId: string, state: PresenceState): void {
  const viewer = presenceByDoc.get(docName)?.get(connId);
  if (!viewer) return;
  viewer.state = state;

  if (state === "editing") {
    let editors = recentEditorsByDoc.get(docName);
    if (!editors) {
      editors = new Map();
      recentEditorsByDoc.set(docName, editors);
    }
    editors.set(viewer.userId, { name: viewer.name, at: Date.now() });
  }
}

/** Rimuove tutte le presenze di un documento — safety net su afterUnloadDocument. */
export function clearPresence(docName: string): void {
  presenceByDoc.delete(docName);
  recentEditorsByDoc.delete(docName);
  organizationByDoc.delete(docName);
}

/**
 * Editor recenti di un documento entro la finestra data — base
 * dell'attribuzione delle mention collaborative (vedi selectRecentEditors,
 * che contiene la logica testata; qui solo lo storage in-memory).
 */
export function getRecentEditors(
  docName: string,
  windowMs: number,
  now: number = Date.now(),
): Array<{ userId: string; name: string }> {
  const editors = recentEditorsByDoc.get(docName);
  if (!editors) return [];
  const entries: RecentEditorEntry[] = Array.from(editors, ([userId, e]) => ({
    userId,
    name: e.name,
    at: e.at,
  }));
  return selectRecentEditors(entries, windowMs, now);
}

/**
 * Istantanea deduplicata per utente: se lo stesso userId ha più connessioni
 * (più tab/finestre) aperte sulla stessa stanza, nello snapshot emerge una
 * sola voce — "editing" se almeno una delle sue connessioni sta modificando,
 * altrimenti "viewing"; `connectedAt` è il più antico (prima connessione
 * dell'utente alla stanza), per un ordinamento stabile lato client.
 */
export function getSnapshot(organizationId: string): PresenceSnapshot {
  const snapshot: PresenceSnapshot = {};

  for (const [docName, room] of presenceByDoc) {
    // Solo le stanze dell'azienda chiesta: la presenza non esce dall'azienda.
    if (organizationByDoc.get(docName) !== organizationId) continue;
    const byUser = new Map<string, ViewerPresence>();

    for (const viewer of room.values()) {
      const existing = byUser.get(viewer.userId);
      if (!existing) {
        byUser.set(viewer.userId, { ...viewer });
        continue;
      }
      if (viewer.state === "editing") existing.state = "editing";
      if (viewer.connectedAt < existing.connectedAt) existing.connectedAt = viewer.connectedAt;
    }

    snapshot[docName] = Array.from(byUser.values());
  }

  return snapshot;
}
