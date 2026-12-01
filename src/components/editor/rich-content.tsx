"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { sanitizeRichHtml } from "@/components/editor/sanitize-rich-html";
import { MENTION_SPAN_CLASSES } from "@/components/editor/mention-styles";
import { TABLE_CLASSES } from "@/components/editor/table-styles";
import { cn } from "@/lib/utils";

/**
 * Renderizza in sola lettura il contenuto di un campo rich-text/collaborativo
 * (note, task/project/description, client/lead notes, …): HTML se il
 * contenuto è già marcato (editor rich, path collaborativo), markdown per il
 * contenuto legacy in plain text/markdown salvato prima della migrazione a
 * rich text. Estratto da `notes-list.tsx` (`NoteContent`) per essere riusato
 * ovunque un campo prima "plain textarea" ora può contenere HTML.
 *
 * NOTA SICUREZZA: l'HTML scritto dal path collaborativo è già sanitizzato
 * server-side dal sidecar (`onStoreDocument`, vedi services/collab/hooks.ts),
 * e lo schema TipTap vincola cosa l'editor può produrre — ma questo componente
 * è l'UNICO punto in cui contenuto HTML salvato finisce in
 * `dangerouslySetInnerHTML`, quindi è anche il choke point giusto per un
 * catch-all difensivo: contenuto scritto via API dirette o righe legacy può
 * arrivare in colonna senza mai passare dal sidecar. Sanitizziamo qui con
 * DOMPurify usando la STESSA allowlist del sidecar (`sanitize-config.ts`,
 * Fase 5 hardening — single source of truth condivisa), così un tag/attributo
 * mai voluto viene rimosso indipendentemente da dove il contenuto è entrato.
 * La regola vive in `sanitize-rich-html.ts`, condivisa con l'anteprima del
 * documento preventivo — l'altro punto di iniezione dell'app.
 * Il ramo markdown (react-markdown) non necessita sanitizzazione: non
 * renderizza HTML grezzo di default.
 */
export function RichContent({
  content,
  className,
}: {
  content?: string | null;
  className?: string;
}) {
  if (!content) return null;

  const cls = cn(className ?? "prose prose-sm dark:prose-invert max-w-none", MENTION_SPAN_CLASSES, TABLE_CLASSES);
  const isHtml = content.trimStart().startsWith("<");

  if (isHtml) {
    return (
      <div className={cls} dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(content) }} />
    );
  }
  return (
    <div className={cls}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}
