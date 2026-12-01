/**
 * URL websocket del sidecar Hocuspocus.
 *
 * In sviluppo `NEXT_PUBLIC_COLLAB_WS_URL` punta al sidecar standalone (es.
 * `ws://localhost:4366`) e va usato così com'è. In produzione la variabile è
 * vuota: il sidecar sta dietro lo stesso host dell'app (reverse proxy su
 * `/collab`), quindi deriviamo l'URL same-origin dal protocollo/host corrente.
 *
 * Usa solo `window.location`: va chiamata esclusivamente lato client (dopo il
 * mount), mai durante il render SSR.
 */
export function collabWsUrl(): string {
  const configured = process.env.NEXT_PUBLIC_COLLAB_WS_URL;
  if (configured) return configured;

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/collab`;
}
