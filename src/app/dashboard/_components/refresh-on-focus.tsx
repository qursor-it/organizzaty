"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

const MIN_INTERVAL_MS = 30_000;

/**
 * Rilancia `router.refresh()` quando la finestra torna in primo piano
 * (cambio tab, alt-tab, ecc.), per limitare i dati stantii tra utenti in
 * una dashboard server-rendered senza polling. Throttled a un refresh ogni
 * 30s per non rifare fetch a raffica se l'utente sbatte tra le tab.
 */
export function RefreshOnFocus() {
  const router = useRouter();
  const lastRefreshAt = useRef(0);

  useEffect(() => {
    function maybeRefresh() {
      const now = Date.now();
      if (now - lastRefreshAt.current < MIN_INTERVAL_MS) return;
      lastRefreshAt.current = now;
      router.refresh();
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
  }, [router]);

  return null;
}
