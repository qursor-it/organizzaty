"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { copyToClipboard } from "@/lib/clipboard";
import { formatRome } from "@/lib/datetime";
import { SOFT_TONE_CLASS, TONE_DOT_CLASS, TONE_TEXT_CLASS } from "@/lib/status-badge";
import { initials, userAvatarStyle } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import {
  auditEntryTitle,
  auditFieldLabel,
  diffAuditPayloads,
  formatAuditValue,
  type AuditChangeKind,
} from "@/modules/audit/audit.diff";
import {
  auditActionLabel,
  auditActionTone,
  auditEntityLabel,
} from "@/modules/audit/audit.types";
import type { AuditEntryView } from "./audit-log-table";

/**
 * Dove porta l'entità toccata. Le entità con una pagina di dettaglio ci
 * puntano direttamente, le altre alla loro lista. La finanza personale è
 * volutamente esclusa: l'audit lo leggono anche gli admin, quelle pagine no.
 */
const ENTITY_HREF: Record<string, (id: string) => string> = {
  Client: (id) => `/dashboard/clienti/${id}`,
  Lead: (id) => `/dashboard/lead/${id}`,
  Quote: (id) => `/dashboard/preventivi/${id}`,
  Invoice: (id) => `/dashboard/fatture/${id}`,
  Project: (id) => `/dashboard/progetti/${id}`,
  Task: (id) => `/dashboard/task/${id}`,
  Note: (id) => `/dashboard/note/${id}`,
  Payment: () => "/dashboard/pagamenti",
  MoneyAccount: () => "/dashboard/soldi",
  MoneyMovement: () => "/dashboard/soldi",
  Expense: () => "/dashboard/spese",
  FixedCost: () => "/dashboard/costi-fissi",
  RecurringIncome: () => "/dashboard/incassi-ricorrenti",
  User: () => "/dashboard/utenti",
  ApiToken: () => "/dashboard/impostazioni",
  AppSettings: () => "/dashboard/impostazioni",
  // Communication non ha una pagina propria (vive dentro cliente o lead) e
  // dalla sola entry non si sa quale delle due: nessun link.
};

function entityHref(entityType: string, entityId: string): string | undefined {
  // I nomi storici scritti dal sidecar sono gli stessi in minuscolo (vedi
  // auditEntityTypeValues): normalizzare l'iniziale li riporta sul canonico.
  const canonico = entityType.charAt(0).toUpperCase() + entityType.slice(1);
  return ENTITY_HREF[canonico]?.(entityId);
}

const KIND_LABEL: Record<AuditChangeKind, string> = {
  added: "aggiunto",
  removed: "rimosso",
  changed: "modificato",
};

const KIND_DOT: Record<AuditChangeKind, string> = {
  added: TONE_DOT_CLASS.success,
  removed: TONE_DOT_CLASS.danger,
  changed: TONE_DOT_CLASS.info,
};

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copiato, setCopiato] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={copiato ? "Copiato!" : label}
      className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      onClick={() => {
        void copyToClipboard(value);
        setCopiato(true);
        setTimeout(() => setCopiato(false), 1500);
      }}
    >
      {value}
      {copiato ? (
        <Check className={cn("size-3 shrink-0", TONE_TEXT_CLASS.success)} aria-hidden />
      ) : (
        <Copy className="size-3 shrink-0" aria-hidden />
      )}
    </button>
  );
}

function Riga({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

/** Dettaglio di una entry: chi, cosa, e il confronto campo per campo. */
export function AuditEntrySheet({
  entry,
  onClose,
}: {
  entry: AuditEntryView | null;
  onClose: () => void;
}) {
  if (!entry) return null;

  const changes = diffAuditPayloads(entry.before, entry.after);
  const titolo = auditEntryTitle(entry);
  const href = entityHref(entry.entityType, entry.entityId);
  const quando = formatRome(new Date(entry.createdAt), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader className="gap-2 border-b">
          <Badge
            className={cn(
              "w-fit border font-normal",
              SOFT_TONE_CLASS[auditActionTone(entry.action)],
            )}
          >
            {auditActionLabel(entry.action)}
          </Badge>
          <SheetTitle className="text-base">
            {auditEntityLabel(entry.entityType)}
            {titolo ? (
              <span className="font-normal text-muted-foreground"> · {titolo}</span>
            ) : null}
          </SheetTitle>
          <SheetDescription className="first-letter:uppercase">{quando}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-4">
          {/* ── Chi e cosa ── */}
          <section className="rounded-lg border bg-muted/20 px-3 py-2">
            <Riga label="Autore">
              {entry.userId || entry.userName !== null ? (
                <span className="flex items-center justify-end gap-2">
                  <span
                    className="flex size-6 items-center justify-center rounded-full text-micro font-semibold"
                    style={userAvatarStyle(entry.userId ?? entry.userName)}
                  >
                    {initials(entry.userName ?? "?")}
                  </span>
                  {entry.userName ?? "Utente rimosso"}
                  {!entry.userId ? <span className="text-xs text-muted-foreground">via supporto</span> : null}
                </span>
              ) : (
                "Sistema"
              )}
            </Riga>
            <Riga label="ID entità">
              <CopyButton value={entry.entityId} label="Copia ID entità" />
            </Riga>
            {entry.ipAddress ? (
              <Riga label="Indirizzo IP">
                <span className="font-mono text-xs">{entry.ipAddress}</span>
              </Riga>
            ) : null}
            {entry.userAgent ? (
              <Riga label="Dispositivo">
                <span className="text-xs text-muted-foreground">{entry.userAgent}</span>
              </Riga>
            ) : null}
          </section>

          {/* ── Confronto campo per campo ── */}
          <section className="space-y-2">
            <h3 className="text-sm font-medium">
              Modifiche
              {changes.length > 0 ? (
                <span className="ml-1.5 font-normal text-muted-foreground">
                  ({changes.length})
                </span>
              ) : null}
            </h3>
            {changes.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                {/* Due casi diversi: una entry senza snapshot (finanza
                    personale, per scelta) e una con snapshot identici (una
                    sessione di editing chiusa senza modifiche). */}
                {entry.before === null && entry.after === null
                  ? "Questa operazione non registra i dati modificati."
                  : "Nessun campo è cambiato."}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {changes.map((c) => (
                  <li key={c.field} className="space-y-1 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn("size-1.5 shrink-0 rounded-full", KIND_DOT[c.kind])}
                        aria-hidden
                      />
                      <span className="text-sm font-medium">{auditFieldLabel(c.field)}</span>
                      <span className="text-xs text-muted-foreground">{KIND_LABEL[c.kind]}</span>
                    </div>
                    {/* Su una creazione ogni campo mostrerebbe "— → valore":
                        una colonna di trattini che non dice niente. Si mostra
                        solo il lato che esiste davvero. */}
                    <div className="flex flex-wrap items-center gap-2 pl-3.5 text-sm">
                      {c.kind !== "added" ? (
                        <span className="max-w-full break-words text-muted-foreground line-through decoration-muted-foreground/50">
                          {formatAuditValue(c.before)}
                        </span>
                      ) : null}
                      {c.kind === "changed" ? (
                        <ArrowRight
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      ) : null}
                      {c.kind !== "removed" ? (
                        <span className="max-w-full break-words font-medium">
                          {formatAuditValue(c.after)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Snapshot integrali, per chi deve verificare tutto ── */}
          {entry.before !== null || entry.after !== null ? (
            <details className="rounded-lg border">
              <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground">
                Snapshot completi (JSON)
              </summary>
              <pre className="overflow-auto border-t bg-muted/40 p-3 text-xs">
                {JSON.stringify({ before: entry.before, after: entry.after }, null, 2)}
              </pre>
            </details>
          ) : null}

          {href ? (
            <Button variant="outline" className="w-full" asChild>
              <Link href={href}>
                Apri {auditEntityLabel(entry.entityType).toLowerCase()}
                <ExternalLink className="size-4" />
              </Link>
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
