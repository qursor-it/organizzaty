"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Check, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { it } from "date-fns/locale";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { keepOpenWhileVisible } from "@/lib/tab-visibility";
import {
  browserNotificationsEnabled,
  pickNewNotifications,
  readCursor,
  writeCursor,
} from "@/lib/browser-notifications";
import { EmptyState } from "@/app/dashboard/_components/empty-state";

const FOCUS_THROTTLE_MS = 30_000;
const SSE_RECONNECT_BASE_MS = 1_000;
const SSE_RECONNECT_MAX_MS = 15_000;
const SSE_POLL_FALLBACK_MS = 60_000;
/** In background lo stream SSE si chiude (`keepOpenWhileVisible`): per le notifiche di sistema si controlla a questo ritmo, il minimo che i browser concedono alle schede nascoste. */
const HIDDEN_CHECK_MS = 60_000;

/** Forma della riga di notifica così come arriva sul filo (Date → stringa ISO via JSON). */
interface NotificationItem {
  id: string;
  actorId: string | null;
  actorName: string | null;
  title: string;
  snippet: string | null;
  url: string;
  readAt: string | null;
  createdAt: string;
}

type ListState = "idle" | "loading" | "error" | "ready";

function unreadLabel(count: number): string {
  if (count <= 0) return "Notifiche";
  return `Notifiche (${count} non lett${count === 1 ? "a" : "e"})`;
}

/**
 * Sottoscrizione live del badge notifiche via SSE (`/api/v1/notifications/events`,
 * relay del topic personale `userTopic(user.id)`, vedi
 * `src/app/api/v1/notifications/events/route.ts`). Pattern gemello di
 * `BoardSyncProvider` (`src/app/dashboard/kanban/board-sync-provider.tsx`):
 * il primo messaggio di ogni connessione è un baseline (nessun bump), i
 * successivi con revisione maggiore invocano `onBump`. Una revisione minore
 * della baseline è una regressione (sidecar riavviato, contatore in-memory
 * azzerato, vedi `sse-relay.ts`): viene adottata come nuova baseline e
 * comunque invoca `onBump` una volta, perché non sappiamo cosa ci siamo
 * persi. Su errore la source si
 * chiude e si riconnette con backoff esponenziale (1s→15s cap); nel frattempo
 * si arma un polling di fallback che richiama `onBump` ogni 60s, spento non
 * appena arriva un messaggio dalla nuova connessione (riconnessione riuscita,
 * baseline incluso). Se `EventSource` non è disponibile (SSR/ambiente di
 * test) l'hook è un no-op: la campanella resta usabile via refetch su focus.
 */
function useNotificationsLive(onBump: () => void) {
  const onBumpRef = useRef(onBump);
  onBumpRef.current = onBump;

  useEffect(() => {
    if (typeof EventSource === "undefined") return;

    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    let lastRev: number | null = null;
    let reconnectDelay = SSE_RECONNECT_BASE_MS;

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = undefined;
      }
    };

    const startPolling = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => onBumpRef.current(), SSE_POLL_FALLBACK_MS);
    };

    const connect = () => {
      if (cancelled || source) return;
      source = new EventSource("/api/v1/notifications/events");
      source.onmessage = (event) => {
        reconnectDelay = SSE_RECONNECT_BASE_MS;
        stopPolling(); // messaggio ricevuto: la connessione è viva.
        const rev = Number(event.data);
        if (!Number.isFinite(rev)) return;
        if (lastRev === null) {
          lastRev = rev; // baseline della connessione: nessun bump
          return;
        }
        if (rev === lastRev) return; // heartbeat: nessuna revisione nuova
        if (rev < lastRev) {
          // Regressione: il sidecar è ripartito e il suo contatore in-memory
          // è ripartito da 0 (vedi sse-relay.ts). Non sappiamo cosa ci siamo
          // persi nel frattempo, quindi adottiamo `rev` come nuova baseline e
          // facciamo comunque un refetch (economico) per riallinearci.
          lastRev = rev;
          onBumpRef.current();
          return;
        }
        lastRev = rev;
        onBumpRef.current();
      };
      source.onerror = () => {
        source?.close();
        source = null;
        if (cancelled) return;
        startPolling();
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, SSE_RECONNECT_MAX_MS);
      };
    };

    // In background la connessione si chiude (niente polling: al ritorno il
    // refetch su visibilità e la baseline della nuova source riallineano).
    // `lastRev` sopravvive, quindi un bump perso nel frattempo si vede subito.
    const disconnect = () => {
      source?.close();
      source = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      stopPolling();
    };

    const stop = keepOpenWhileVisible(connect, disconnect);

    return () => {
      cancelled = true;
      stop();
    };
  }, []);
}

/**
 * Campanella notifiche nell'header: badge non letti (cap "9+"), popover con
 * la pagina 1 delle notifiche, click riga = segna letta (ottimistico) +
 * naviga, footer "segna tutte". Il conteggio si riallinea live via SSE
 * (`useNotificationsLive`, bump → refetch, con fallback a polling 60s se
 * disconnessa) e comunque al refocus della finestra (throttled) come rete di
 * sicurezza indipendente.
 */
export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [listState, setListState] = useState<ListState>("idle");
  const lastCountFetchAt = useRef(0);
  const mountedAt = useRef(new Date().toISOString());

  const fetchList = useCallback(async (): Promise<NotificationItem[] | null> => {
    setListState("loading");
    try {
      const res = await fetch("/api/v1/notifications?page=1");
      if (!res.ok) throw new Error("Richiesta fallita");
      const json = await res.json();
      const list: NotificationItem[] = Array.isArray(json?.data) ? json.data : [];
      setItems(list);
      setListState("ready");
      return list;
    } catch {
      setListState("error");
      return null;
    }
  }, []);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) void fetchList();
  }

  const refreshUnreadCount = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/notifications/unread-count");
      if (!res.ok) return;
      const json = await res.json();
      if (typeof json?.data?.count === "number") setUnread(json.data.count);
    } catch {
      // best-effort: un refetch saltato non è un problema, il badge resta quello vecchio.
    }
  }, []);

  // Ref: il click sul popup di sistema arriva fuori dal ciclo di render.
  const rowClickRef = useRef<(n: NotificationItem) => void>(() => {});

  /**
   * Annuncia le notifiche nuove: toast se la scheda è visibile, popup di
   * sistema se è nascosta e l'utente li ha attivati.
   */
  const announceNewNotifications = useCallback(async (list?: NotificationItem[]) => {
    const visible = document.visibilityState === "visible";
    if (!visible && !browserNotificationsEnabled()) return;
    try {
      let items = list;
      if (!items) {
        const res = await fetch("/api/v1/notifications?page=1");
        if (!res.ok) return;
        const json = await res.json();
        items = Array.isArray(json?.data) ? (json.data as NotificationItem[]) : [];
      }
      const cursor = readCursor();
      const since =
        cursor && Date.parse(cursor) > Date.parse(mountedAt.current) ? cursor : mountedAt.current;
      const fresh = pickNewNotifications(items, since);
      if (fresh.length === 0) return;
      writeCursor(fresh[fresh.length - 1].createdAt);
      for (const n of fresh) {
        if (visible) {
          // `id` = id notifica: niente doppioni se la stessa arriva due volte.
          toast(n.title, {
            id: n.id,
            description: n.snippet ?? undefined,
            closeButton: true,
            action: { label: "Apri", onClick: () => rowClickRef.current(n) },
          });
          continue;
        }
        // `tag` = id: con più schede aperte il sistema sostituisce il doppione invece di mostrarlo due volte.
        const popup = new Notification(n.title, { body: n.snippet ?? undefined, tag: n.id, icon: "/logo-icon.svg" });
        popup.onclick = () => {
          window.focus();
          popup.close();
          rowClickRef.current(n);
        };
      }
    } catch {
      // best-effort: un popup perso resta comunque nella campanella.
    }
  }, []);

  const handleLiveBump = useCallback(() => {
    void refreshUnreadCount();
    // Popover aperto: la lista appena riletta basta anche per gli annunci, niente seconda fetch.
    if (open) void fetchList().then((list) => list && announceNewNotifications(list));
    else void announceNewNotifications();
  }, [refreshUnreadCount, fetchList, open, announceNewNotifications]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    function handleVisibility() {
      if (timer) clearInterval(timer);
      timer = undefined;
      if (document.visibilityState === "hidden" && browserNotificationsEnabled()) {
        timer = setInterval(() => void announceNewNotifications(), HIDDEN_CHECK_MS);
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      if (timer) clearInterval(timer);
    };
  }, [announceNewNotifications]);

  useNotificationsLive(handleLiveBump);

  useEffect(() => {
    function maybeRefresh() {
      const now = Date.now();
      if (now - lastCountFetchAt.current < FOCUS_THROTTLE_MS) return;
      lastCountFetchAt.current = now;
      void refreshUnreadCount();
    }
    function handleVisibilityChange() {
      if (document.visibilityState === "visible") maybeRefresh();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", maybeRefresh);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", maybeRefresh);
    };
  }, [refreshUnreadCount]);

  function markRead(n: NotificationItem) {
    if (!n.readAt) {
      const readAt = new Date().toISOString();
      setItems((prev) => prev.map((row) => (row.id === n.id ? { ...row, readAt } : row)));
      setUnread((c) => Math.max(0, c - 1));
      fetch(`/api/v1/notifications/${n.id}/read`, { method: "POST" }).catch(() => {
        // fire-and-forget: la notifica resta segnata letta lato client anche
        // se la POST fallisce, non vale la pena bloccare la navigazione per questo.
      });
    }
  }

  function handleRowClick(n: NotificationItem) {
    markRead(n);
    setOpen(false);
    router.push(n.url);
  }
  rowClickRef.current = handleRowClick;

  async function handleMarkAllRead() {
    const prevItems = items;
    const prevUnread = unread;
    const readAt = new Date().toISOString();
    setItems((prev) => prev.map((row) => ({ ...row, readAt: row.readAt ?? readAt })));
    setUnread(0);
    try {
      const res = await fetch("/api/v1/notifications/read-all", { method: "POST" });
      if (!res.ok) throw new Error("Richiesta fallita");
    } catch {
      setItems(prevItems);
      setUnread(prevUnread);
      toast.error("Impossibile segnare tutte le notifiche come lette");
    }
  }

  const badgeLabel = unread > 9 ? "9+" : String(unread);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={unreadLabel(unread)}
          className="relative"
        >
          <Bell className="size-4" />
          {unread > 0 ? (
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-micro leading-none font-medium text-primary-foreground">
              {badgeLabel}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex max-h-96 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            {listState === "loading" ? (
              <div className="flex items-center justify-center p-6">
                <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
              </div>
            ) : listState === "error" ? (
              <div className="flex flex-col items-center gap-2 p-4 text-center text-sm text-muted-foreground">
                <span>Errore nel caricamento delle notifiche</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void fetchList()}>
                  Riprova
                </Button>
              </div>
            ) : items.length === 0 ? (
              <EmptyState title="Nessuna notifica" />
            ) : (
              <ul className="divide-y">
                {items.map((n) => (
                  <li key={n.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => handleRowClick(n)}
                      className="flex w-full items-start gap-2 py-2.5 pr-9 pl-3 text-left text-sm transition-colors hover:bg-muted/60"
                    >
                      <span
                        className={cn(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          n.readAt ? "bg-transparent" : "bg-primary",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        {n.actorName ? (
                          <span className="block font-semibold">{n.actorName}</span>
                        ) : null}
                        <span className="block">{n.title}</span>
                        {n.snippet ? (
                          <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                            {n.snippet}
                          </span>
                        ) : null}
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true, locale: it })}
                        </span>
                      </span>
                    </button>
                    {n.readAt ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Segna come letta"
                        title="Segna come letta"
                        onClick={() => markRead(n)}
                        className="absolute top-2 right-2 bg-popover opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                      >
                        <Check />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {items.length > 0 ? (
            <div className="shrink-0 border-t p-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full"
                onClick={() => void handleMarkAllRead()}
              >
                Segna tutte come lette
              </Button>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
