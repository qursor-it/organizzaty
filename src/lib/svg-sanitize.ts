import DOMPurify from "isomorphic-dompurify";

export const SVG_MIME_TYPE = "image/svg+xml";

/**
 * Sanifica un file SVG caricato e restituisce i byte PULITI da salvare, oppure
 * `null` se il contenuto non è un documento SVG.
 *
 * L'SVG è un documento XML, non un raster: può contenere `<script>`, handler
 * `on*`, `<foreignObject>` con HTML arbitrario e riferimenti esterni. Finisce in
 * `<img>` dell'app, nelle pagine pubbliche e (come data-URI) nell'HTML mandato
 * al sidecar di stampa, quindi non si salva mai così come arriva: passa dal
 * profilo SVG di DOMPurify, che scarta script, handler `on*`, `foreignObject`,
 * `use` e gli URI `javascript:`. Gli eventuali riferimenti esterni rimasti
 * (es. `url()` in un `<style>`) non vengono caricati: dentro `<img>` il browser
 * non segue risorse esterne di un SVG, e aperto da solo il file viene servito
 * con CSP `default-src 'none'`.
 *
 * Si salva l'output sanificato e non si rifiuta il file "sporco": gli SVG
 * esportati dagli editor grafici contengono spesso metadati innocui che il
 * sanificatore scarta, e rifiutarli renderebbe l'upload inutilizzabile.
 */
export function sanitizeSvg(data: Buffer): Buffer | null {
  const source = data.toString("utf8").replace(/^\uFEFF/, "");
  // Firma "testuale": dopo eventuali prologo XML, commenti e DOCTYPE, la radice
  // deve essere <svg>. Esclude HTML o testo arbitrario dichiarato come SVG.
  const head = source
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>\s*)?/, "")
    .replace(/^(?:\s*(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>))*\s*/i, "");
  if (!/^<svg[\s>]/i.test(head)) return null;

  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["foreignObject", "script"],
  });
  if (!/^<svg[\s>]/i.test(clean.trim())) return null;
  return Buffer.from(clean, "utf8");
}
