import { sanitizeRichHtml } from "@/components/editor/sanitize-rich-html";
import { addDaysToKey, dayKeyInTz, formatRome, timeInRome } from "@/lib/datetime";

/**
 * Formattazione della casella email: date relative a "oggi" nel fuso Rome,
 * oggetti di risposta/inoltro e testo citato. Funzioni pure, `now` passato dal
 * chiamante così i test non dipendono dall'orologio.
 */

type Relative = "today" | "yesterday" | "other";

function relativeDay(date: Date, now: Date): Relative {
  const key = dayKeyInTz(date);
  const today = dayKeyInTz(now);
  if (key === today) return "today";
  if (key === addDaysToKey(today, -1)) return "yesterday";
  return "other";
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Etichetta del gruppo di giorni nella lista: "Oggi", "Ieri", "Lunedì 22 settembre". */
export function dayGroupLabel(date: Date, now: Date): string {
  const rel = relativeDay(date, now);
  if (rel === "today") return "Oggi";
  if (rel === "yesterday") return "Ieri";
  const sameYear = dayKeyInTz(date).slice(0, 4) === dayKeyInTz(now).slice(0, 4);
  return capitalize(
    formatRome(date, {
      weekday: "long",
      day: "numeric",
      month: "long",
      ...(sameYear ? {} : { year: "numeric" }),
    }),
  );
}

/** Ora (oggi), "Ieri" o "22 set" accanto a una riga della lista. */
export function listTimeLabel(date: Date, now: Date): string {
  const rel = relativeDay(date, now);
  if (rel === "today") return timeInRome(date);
  if (rel === "yesterday") return "Ieri";
  const sameYear = dayKeyInTz(date).slice(0, 4) === dayKeyInTz(now).slice(0, 4);
  return formatRome(date, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

/** Momento di una sincronizzazione: "Oggi, 10:41", "Ieri, 17:10", "22 set, 09:00". */
export function syncTimeLabel(date: Date, now: Date): string {
  const rel = relativeDay(date, now);
  const time = timeInRome(date);
  if (rel === "today") return `Oggi, ${time}`;
  if (rel === "yesterday") return `Ieri, ${time}`;
  return `${listTimeLabel(date, now)}, ${time}`;
}

/** Data completa dell'email aperta: "Gio 24 settembre 2026, 10:32". */
export function fullDateLabel(date: Date): string {
  const day = formatRome(date, {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `${capitalize(day)}, ${timeInRome(date)}`;
}

const REPLY_PREFIX = /^(\s*(re|r|ris)\s*:\s*)+/i;
const FORWARD_PREFIX = /^(\s*(fwd?|i|inoltra)\s*:\s*)+/i;

/** "Re: …" una volta sola, anche rispondendo a una risposta. */
export function replySubject(subject: string | null): string {
  const base = (subject ?? "").replace(REPLY_PREFIX, "").trim();
  return `Re: ${base || "(nessun oggetto)"}`;
}

export function forwardSubject(subject: string | null): string {
  const base = (subject ?? "").replace(FORWARD_PREFIX, "").trim();
  return `Fwd: ${base || "(nessun oggetto)"}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Corpo di partenza di una risposta o di un inoltro: due paragrafi vuoti per
 * scrivere, poi l'originale citato. Il testo semplice (email sincronizzate)
 * si escapa e va a capo per paragrafi; l'HTML (email inviate dalla board)
 * passa com'è, sanificato dall'editor.
 */
export function quotedBody(
  original: { body: string; from: string; date: Date },
  kind: "reply" | "forward",
): string {
  const header =
    kind === "reply"
      ? `Il ${fullDateLabel(original.date)}, ${original.from} ha scritto:`
      : `Messaggio inoltrato da ${original.from}, ${fullDateLabel(original.date)}`;
  const isHtml = original.body.trimStart().startsWith("<");
  const quoted = isHtml
    ? sanitizeRichHtml(original.body)
    : original.body
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
        .join("");
  return `<p></p><p></p><p>${escapeHtml(header)}</p><blockquote>${quoted}</blockquote>`;
}

/** Iniziali per l'avatar di un contatto (nome o, in mancanza, indirizzo). */
export function contactInitials(nameOrAddress: string): string {
  const source = nameOrAddress.includes("@")
    ? (nameOrAddress.split("@")[0] ?? "").replace(/[._+-]+/g, " ")
    : nameOrAddress;
  const words = source.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}
