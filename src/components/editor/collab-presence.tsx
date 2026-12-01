"use client";

import { useEffect, useState } from "react";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import {
  CollabAvatar,
  CollabAvatarOverflow,
} from "@/components/editor/collab-avatar";

interface RemoteAwarenessState {
  user?: { name: string; color: string };
  editing?: boolean;
}

export interface CollabPeer {
  key: string;
  name: string;
  color: string;
  editing: boolean;
}

const MAX_PEER_AVATARS = 4;

export function useAwarenessPeers(
  provider: HocuspocusProvider,
): CollabPeer[] {
  const [peers, setPeers] = useState<CollabPeer[]>([]);

  useEffect(() => {
    function computePeers() {
      const awareness = provider.awareness;
      if (!awareness) return;
      const localId = awareness.clientID;
      const byKey = new Map<string, CollabPeer>();
      (awareness.getStates() as Map<number, RemoteAwarenessState>).forEach(
        (state, clientId) => {
          if (clientId === localId) return;
          const user = state.user;
          if (!user?.name) return;
          const key = `${user.name}::${user.color}`;
          const editing = Boolean(state.editing);
          const existing = byKey.get(key);
          if (existing) {
            existing.editing = existing.editing || editing;
          } else {
            byKey.set(key, {
              key,
              name: user.name,
              color: user.color,
              editing,
            });
          }
        },
      );
      setPeers(Array.from(byKey.values()));
    }

    computePeers();
    provider.on("awarenessChange", computePeers);
    return () => {
      provider.off("awarenessChange", computePeers);
    };
  }, [provider]);

  return peers;
}

export function EditorPresenceCluster({
  provider,
}: {
  provider: HocuspocusProvider;
}) {
  const peers = useAwarenessPeers(provider);
  if (peers.length === 0) return null;

  const shown = peers.slice(0, MAX_PEER_AVATARS);
  const overflow = peers.length - shown.length;

  return (
    <div
      className="flex items-center -space-x-2"
      aria-label="Altri collaboratori connessi"
    >
      {shown.map((peer) => (
        <CollabAvatar
          key={peer.key}
          name={peer.name}
          color={peer.color}
          editing={peer.editing}
          label={
            peer.editing
              ? `${peer.name} · sta modificando`
              : `${peer.name} · sta guardando`
          }
        />
      ))}
      {overflow > 0 ? (
        <CollabAvatarOverflow
          count={overflow}
          names={peers.slice(MAX_PEER_AVATARS).map((p) => p.name)}
        />
      ) : null}
    </div>
  );
}
