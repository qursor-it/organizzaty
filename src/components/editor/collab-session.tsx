"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import { collabWsUrl } from "@/components/editor/collab-ws-url";
import { useCollabStatus } from "@/components/editor/collab-status-provider";

const SYNC_WATCHDOG_MS = 2500;
const SYNC_WATCHDOG_MS_ONLINE = 1200;

export interface CollabUser {
  id: string;
  name: string;
  color: string;
}

interface CollabTicket {
  ticket: string;
  user: CollabUser;
}

export async function fetchTicket(): Promise<CollabTicket> {
  const res = await fetch("/api/v1/collab/ticket");
  if (!res.ok) {
    throw new Error(
      `Impossibile avviare la sessione collaborativa (HTTP ${res.status})`,
    );
  }
  const body = (await res.json()) as { data: CollabTicket };
  return body.data;
}

export type ConnectionStatus = "connecting" | "connected" | "disconnected";
export type CollabMode = "loading" | "collab" | "fallback";

export interface CollabSession {
  mode: CollabMode;
  docName: string;
  ydoc: Y.Doc;
  provider: HocuspocusProvider | null;
  user: CollabUser | null;
  connection: ConnectionStatus;
  synced: boolean;
}

export function useCollabSession({
  docName,
  onFirstSynced,
}: {
  docName: string;
  onFirstSynced?: (ydoc: Y.Doc) => void;
}): CollabSession {
  const collabStatus = useCollabStatus();
  const initialStatusRef = useRef(collabStatus);
  const onFirstSyncedRef = useRef(onFirstSynced);
  onFirstSyncedRef.current = onFirstSynced;

  const [ydoc] = useState(() => new Y.Doc());
  const [mode, setMode] = useState<CollabMode>(() =>
    initialStatusRef.current === "offline" ? "fallback" : "loading",
  );
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  const [user, setUser] = useState<CollabUser | null>(null);
  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const seededRef = useRef(false);

  useEffect(() => {
    if (initialStatusRef.current === "offline") return;

    let cancelled = false;

    // Il fetch del ticket e l'apertura del WebSocket partono in parallelo
    // invece che in sequenza: il provider si connette subito (handshake
    // TCP/TLS in corso) mentre il ticket è ancora in volo, e la callback
    // `token` attende la stessa promise già in corso solo quando serve per
    // l'handshake — risparmia un round-trip pieno a ogni apertura nota.
    const ticketPromise = fetchTicket();
    let ticketConsumed = false;

    const prov = new HocuspocusProvider({
      url: collabWsUrl(),
      name: docName,
      token: async () => {
        if (!ticketConsumed) {
          ticketConsumed = true;
          return (await ticketPromise).ticket;
        }
        return (await fetchTicket()).ticket;
      },
      document: ydoc,
    });
    setProvider(prov);

    ticketPromise
      .then((ticket) => {
        if (!cancelled) setUser(ticket.user);
      })
      .catch(() => {
        if (!cancelled) setMode("fallback");
      });

    const initialWatchdogMs =
      initialStatusRef.current === "online"
        ? SYNC_WATCHDOG_MS_ONLINE
        : SYNC_WATCHDOG_MS;

    const watchdogTimer = setTimeout(() => {
      prov.disconnect();
      setMode((m) => (m === "loading" ? "fallback" : m));
    }, initialWatchdogMs);

    prov.on("status", ({ status }: { status: string }) => {
      setConnection(status === "connected" ? "connected" : "disconnected");
    });

    prov.on("synced", ({ state }: { state: boolean }) => {
      setSynced(state);
      if (!state) return;
      clearTimeout(watchdogTimer);

      if (!seededRef.current) {
        seededRef.current = true;
        onFirstSyncedRef.current?.(ydoc);
      }

      setMode((m) => (m === "fallback" ? m : "collab"));
    });

    return () => {
      cancelled = true;
      clearTimeout(watchdogTimer);
      prov.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { mode, docName, ydoc, provider, user, connection, synced };
}

export function useEditingAwareness(provider: HocuspocusProvider | null) {
  const editingIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const providerRef = useRef(provider);
  providerRef.current = provider;

  useEffect(() => {
    return () => {
      if (editingIdleTimer.current) clearTimeout(editingIdleTimer.current);
    };
  }, []);

  return useMemo(
    () => ({
      onFocus: () => {
        if (editingIdleTimer.current) clearTimeout(editingIdleTimer.current);
        providerRef.current?.setAwarenessField("editing", true);
      },
      onUpdate: () => {
        providerRef.current?.setAwarenessField("editing", true);
        if (editingIdleTimer.current) clearTimeout(editingIdleTimer.current);
        editingIdleTimer.current = setTimeout(() => {
          providerRef.current?.setAwarenessField("editing", false);
        }, 1500);
      },
      onBlur: () => {
        if (editingIdleTimer.current) clearTimeout(editingIdleTimer.current);
        providerRef.current?.setAwarenessField("editing", false);
      },
    }),
    [],
  );
}

export function ConnectingPlaceholder({
  className,
  minHeightPx,
}: {
  className?: string;
  minHeightPx?: number;
}) {
  return (
    <div className={className}>
      <div
        className="flex items-center justify-center p-3 text-sm text-muted-foreground"
        style={minHeightPx ? { minHeight: minHeightPx } : undefined}
      >
        Connessione…
      </div>
    </div>
  );
}
