/**
 * Allowlist HTML condivisa per la sanitizzazione dei campi collaborativi.
 *
 * Fonte di verità unica per due consumatori indipendenti:
 * - il sidecar Hocuspocus (`services/collab/hooks.ts`), che sanitizza con
 *   `sanitize-html` (Node) prima del write-back sulla colonna origine;
 * - il render lato app (`src/components/editor/sanitize-rich-html.ts`), che
 *   sanitizza con `isomorphic-dompurify` come catch-all difensivo prima di
 *   `dangerouslySetInnerHTML` (copre scritture dirette via API o righe
 *   legacy non passate dal sidecar).
 *
 * Framework-free per costruzione: SOLO dati/tipi plain, nessun import di
 * `sanitize-html` o `dompurify` — altrimenti si trascinerebbe un sanitizzatore
 * Node nel bundle client (o uno client-side nel sidecar) solo per condividere
 * l'elenco di tag/attributi/schemi ammessi.
 *
 * Riflette esattamente i tag producibili da collabExtensions (TipTap
 * StarterKit + Image, Mention e TableKit, vedi src/lib/collab/extensions.ts):
 * niente script/style/attributi "on*", solo markup di formattazione testo.
 */

/** Tag HTML ammessi nel contenuto dei campi collaborativi. */
export const ALLOWED_TAGS: string[] = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
  "hr",
  // Nodo Image (estensione TipTap Image, Fase 4): blocco <img> per immagini
  // inline caricate via attachment API.
  "img",
  // Nodo @mention (estensione TipTap Mention, Fase 3): un tag inline in più
  // rispetto a quelli producibili da StarterKit — non uno "span generico"
  // (nessun'altra estensione emette <span>), quindi resta vero che l'allowlist
  // rispecchia esattamente lo schema ProseMirror condiviso.
  "span",
  // Nodi tabella (TableKit): generateHTML emette table > colgroup/col + tbody
  // > tr > th/td; `thead` arriva da markdown (marked) e HTML incollato, e il
  // parser dello schema lo appiattisce in righe.
  "table",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  // Checklist (TaskList/TaskItem): ul > li > (label > input + span) + div.
  // `input` resta FUORI apposta: lo stato è in `li[data-checked]`, che il
  // parser dello schema rilegge da solo, e così nell'HTML salvato non entra
  // mai un campo di form (un finto form di credenziali dentro RichContent).
  // La casella in sola lettura la disegna il CSS sullo span.
  "label",
  "div",
  // Toggle (Details): details > summary + div[data-type=detailsContent]. In
  // sola lettura è un <details> nativo, che si apre e chiude senza JS.
  "details",
  "summary",
  // Evidenziatore (Highlight, un solo colore): <mark> senza attributi.
  "mark",
];

/** Attributi ammessi per tag (chiave = nome tag, valore = attributi ammessi). */
export const ALLOWED_ATTR: Record<string, string[]> = {
  a: ["href"],
  img: ["src", "alt", "width", "height"],
  // data-type/data-id/data-label: attributi del nodo mention (vedi
  // extractMentionIds in src/lib/mentions.ts, che li rilegge da qui). NOTA:
  // DOMPurify (sanitize-rich-html.ts, lato client) non supporta un allowlist
  // per-tag — appiattisce ALLOWED_ATTR in un unico elenco (FLAT_ALLOWED_ATTR)
  // valido per QUALSIASI tag, quindi lato client questi data-* sono ammessi
  // anche su tag diversi da span. Sono inerti su altri tag (nessuno stile o
  // comportamento li interpreta lì), quindi accettato — sanitize-html lato
  // sidecar resta invece scoped per-tag come scritto qui sotto.
  span: ["data-type", "data-id", "data-label"],
  // Celle unite. Lo `style` inline (min-width della tabella, text-align delle
  // celle) resta fuori: con DOMPurify non si può restringere a proprietà
  // sicure, quindi l'allineamento delle colonne non sopravvive al salvataggio.
  th: ["colspan", "rowspan"],
  td: ["colspan", "rowspan"],
  // Checklist: `ul[data-type=taskList]`, `li[data-type=taskItem][data-checked]`.
  ul: ["data-type"],
  li: ["data-type", "data-checked"],
  // Contenuto del toggle (`div[data-type=detailsContent]`) e callout
  // (`div[data-type=callout][data-variant]`). Con DOMPurify l'allowlist è
  // piatta, quindi `data-variant` passa su qualsiasi tag: inerte come i data-*
  // delle mention, lo legge solo il CSS del callout.
  div: ["data-type", "data-variant"],
};

/** Schemi URL ammessi per attributi come `a[href]` (es. blocca `javascript:`). */
export const ALLOWED_SCHEMES: string[] = ["http", "https", "mailto"];
