/**
 * Notifiche di sistema del browser (API `Notification`) mentre una scheda della
 * board è aperta. Nessun service worker né push server: la scelta vale per
 * questo browser (localStorage), il permesso lo custodisce il browser.
 */
const ENABLED_KEY = "hub:browser-notifications";
/** createdAt (ISO) dell'ultima notifica già mostrata: condiviso fra le schede per non ripeterla. */
const CURSOR_KEY = "hub:browser-notifications:last";

export function browserNotificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function browserNotificationsEnabled(): boolean {
  return (
    browserNotificationsSupported() &&
    Notification.permission === "granted" &&
    localStorage.getItem(ENABLED_KEY) === "1"
  );
}

export function setBrowserNotificationsEnabled(enabled: boolean): void {
  if (enabled) localStorage.setItem(ENABLED_KEY, "1");
  else localStorage.removeItem(ENABLED_KEY);
}

export function readCursor(): string | null {
  return localStorage.getItem(CURSOR_KEY);
}

export function writeCursor(iso: string): void {
  localStorage.setItem(CURSOR_KEY, iso);
}

/**
 * Le notifiche da mostrare: non lette e create dopo `since` (ISO), dalla più
 * vecchia alla più nuova. `since` è il max fra cursore condiviso e apertura
 * della pagina, così al primo caricamento non riemergono le vecchie.
 */
export function pickNewNotifications<T extends { readAt: string | null; createdAt: string }>(
  items: T[],
  since: string,
): T[] {
  const sinceMs = Date.parse(since);
  return items
    .filter((n) => !n.readAt && Date.parse(n.createdAt) > sinceMs)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
