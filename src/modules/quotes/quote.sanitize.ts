import sanitizeHtml from "sanitize-html";
import { ALLOWED_ATTR, ALLOWED_SCHEMES, ALLOWED_TAGS } from "@/lib/collab/sanitize-config";
import type { QuoteDocumentSnapshot } from "./quote.types";

/**
 * Sanitizzazione dei campi rich-text del documento preventivo (introduzione,
 * descrizione delle fasi, corpo delle clausole, contenuto delle sezioni).
 *
 * Stessa allowlist dei campi collaborativi (`src/lib/collab/sanitize-config.ts`,
 * fonte di verità unica): l'HTML che arriva qui nasce dallo stesso editor
 * TipTap, ma NON passa dal sidecar Hocuspocus — arriva da una Server Action o
 * dalle API, quindi la sanitizzazione va fatta a questo confine, lato server,
 * prima di scrivere. Il render lato app resta comunque difensivo.
 *
 * Unica differenza dall'allowlist condivisa: `img[src]` (vedi sotto). È una
 * restrizione LOCALE dei campi preventivo — le note collaborative non finiscono
 * in un documento stampato e non hanno un Chromium a valle, quindi non c'è
 * ragione di stringere anche a loro (né di far divergere la fonte condivisa).
 */

/**
 * `src` ammessi in un `<img>` dei campi documento.
 *
 * Il documento preventivo è dichiarato autoportante: in stampa lo compone
 * `quote-version.service.ts` con gli asset già in data-URI e il Chromium del
 * sidecar non ha rete (`blockAllNetwork` in services/pdf/browser.ts). Un `src`
 * remoto qui non mostrerebbe quindi nessuna immagine: sarebbe solo un SSRF
 * cieco persistito in colonna, pronto a partire dalla rete interna il giorno
 * in cui qualcuno rende quell'HTML fuori dal sidecar. Resta ammesso soltanto
 * ciò che il documento può davvero mostrare.
 */
const ALLOWED_IMG_SRC: RegExp[] = [
  // Immagine incorporata: la forma in cui viaggiano gli asset legittimi della
  // stampa (vedi `toDataUri` in quote-version.assets.ts).
  /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+={0,2}$/i,
  // Allegato caricato dall'editor: percorso RELATIVO, quindi same-origin per
  // costruzione (vedi src/components/editor/image-upload-plugin.ts; stessa
  // forma di `ATTACHMENT_PREVIEW_URL` in quote-version.service.ts).
  /^\/api\/v1\/attachments\/[a-z0-9_-]+\/preview$/i,
];

function isAllowedImgSrc(src: string | undefined): boolean {
  return src !== undefined && ALLOWED_IMG_SRC.some((pattern) => pattern.test(src));
}

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTR,
  allowedSchemes: ALLOWED_SCHEMES,
  // `data` non è fra gli schemi condivisi: senza questa eccezione per-tag
  // sanitize-html butterebbe via anche i data-URI ammessi qui sopra. Vale SOLO
  // per `img`, quindi `a[href]` resta http/https/mailto come altrove.
  allowedSchemesByTag: { img: ["data"] },
  transformTags: {
    img: (tagName, attribs) => {
      const kept = { ...attribs };
      // Si toglie l'attributo, non si riscrive il valore: `src` è l'unico modo
      // che un `<img>` ha per far partire una richiesta.
      if (!isAllowedImgSrc(kept.src)) delete kept.src;
      return { tagName, attribs: kept };
    },
  },
  // Un `<img>` senza `src` non stampa niente: si porta via il guscio invece di
  // lasciare un riquadro vuoto nel documento.
  exclusiveFilter: (frame) => frame.tag === "img" && frame.attribs.src === undefined,
};

export function sanitizeQuoteHtml(html: string): string {
  return sanitizeHtml(html, SANITIZE_OPTIONS);
}

/**
 * Variante per i campi opzionali: `undefined` resta `undefined` ("non
 * toccare"), mentre un contenuto che si svuota dopo la sanitizzazione diventa
 * `null` — non una stringa vuota che il template poi renderizzerebbe come una
 * sezione fantasma.
 */
export function sanitizeOptionalQuoteHtml(
  html: string | null | undefined,
): string | null | undefined {
  if (html === undefined) return undefined;
  if (html === null) return null;
  return sanitizeQuoteHtml(html) || null;
}

/**
 * Ri-sanitizzazione dei frammenti rich-text di uno SNAPSHOT di versione, come
 * difesa in profondità prima della stampa.
 *
 * Perché serve, se la scrittura sanitizza già: lo snapshot è JSON congelato in
 * una colonna JSONB e può essere più vecchio del sanitizer, o essere stato
 * copiato da righe entrate in colonna per altre vie (API dirette, dati
 * migrati). A valle c'è un Chromium con `--no-sandbox` che esegue quell'HTML:
 * è l'ultimo posto in cui accontentarsi di "a monte era pulito".
 *
 * Si sanitizzano i FRAMMENTI, non il documento renderizzato: l'allowlist
 * condivisa non conosce `<style>`, `<table>` né gli attributi `class` del
 * template, quindi passarle la pagina intera la smonterebbe. È lo stesso
 * taglio dell'anteprima (`quote-preview.tsx`), sull'altro lato del confine.
 *
 * Non muta nulla: lo snapshot resta immutabile, questa è una copia da
 * stampare.
 */
export function sanitizeSnapshotRichHtml(
  snapshot: QuoteDocumentSnapshot,
): QuoteDocumentSnapshot {
  return {
    ...snapshot,
    introHtml: sanitizeOptionalQuoteHtml(snapshot.introHtml) ?? null,
    lines: snapshot.lines.map((line) => ({
      ...line,
      descriptionHtml: sanitizeOptionalQuoteHtml(line.descriptionHtml) ?? null,
    })),
    clauses: snapshot.clauses.map((clause) => ({
      ...clause,
      bodyHtml: sanitizeQuoteHtml(clause.bodyHtml),
    })),
    sections: snapshot.sections.map((section) => ({
      ...section,
      // `contentHtml` è opzionale (non nullable) nello schema delle sezioni:
      // un contenuto svuotato dalla sanitizzazione torna `undefined`, che il
      // view-model già tratta come "sezione senza contenuto".
      contentHtml: sanitizeOptionalQuoteHtml(section.contentHtml) ?? undefined,
    })),
  };
}
