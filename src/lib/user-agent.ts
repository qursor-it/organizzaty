/**
 * Riconoscimento telefono dallo user-agent, per scegliere la landing di
 * default (/dashboard → vista mobile planner sui telefoni). Volutamente
 * minimale: "Mobi" copre Chrome/Firefox/Safari mobile (iPad e tablet
 * Android non lo espongono e restano sulla dashboard standard, corretta
 * per schermi grandi). Heuristica di landing, non di layout: il layout
 * responsive resta guidato dalle media query.
 */
export function isMobileUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return false;
  return /Mobi|iPhone/i.test(ua);
}
