/**
 * Font di Excalidraw solo dall'app (edizione local-offline, piano F5).
 *
 * Excalidraw dà a ogni font due sorgenti: la copia servita dall'app
 * (`EXCALIDRAW_ASSET_PATH`, copiata in public/fonts da
 * scripts/copy-excalidraw-fonts.mjs) e, come ripiego, esm.sh. Chromium, e
 * quindi anche WebView2, chiede la seconda appena il FontFace nasce, anche se
 * poi carica la prima: 230 richieste verso fuori a ogni apertura del canvas,
 * tutte bloccate dalla CSP (`font-src 'self'`). Qui le sorgenti fuori
 * dall'origine dell'app si tolgono prima che il FontFace nasca.
 */

/**
 * Lascia in un `src` di @font-face le sole sorgenti di questa origine. Se non
 * ne resta nessuna lo lascia com'è: un FontFace senza sorgenti non si carica.
 */
export function sameOriginFontSources(source: string, origin: string): string {
  const kept = source.split(/,\s*(?=url\()/).filter((part) => {
    const match = /^url\((['"]?)(.*?)\1\)/.exec(part.trim());
    if (!match) return true;
    try {
      return new URL(match[2], origin).origin === origin;
    } catch {
      return false;
    }
  });
  return kept.length > 0 ? kept.join(", ") : source;
}

let installed = false;

/**
 * Sostituisce `window.FontFace` con una sottoclasse che filtra le sorgenti.
 * Da chiamare prima di importare Excalidraw: i suoi FontFace nascono al primo
 * uso dei font. Tocca solo i FontFace creati da script, cioè quelli di
 * Excalidraw: i font dei fogli di stile non passano da qui.
 */
export function installSameOriginFontFaces(): void {
  if (installed || typeof window === "undefined" || !window.FontFace) return;
  installed = true;
  const NativeFontFace = window.FontFace;
  window.FontFace = class extends NativeFontFace {
    constructor(
      family: string,
      source: string | BufferSource,
      descriptors?: FontFaceDescriptors,
    ) {
      super(
        family,
        typeof source === "string" ? sameOriginFontSources(source, window.location.origin) : source,
        descriptors,
      );
    }
  };
}
