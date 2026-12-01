"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dayKeyInTz, formatRome } from "@/lib/datetime";
import { SOFT_TONE_CLASS } from "@/lib/status-badge";
import { initials, userAvatarStyle } from "@/lib/user-color";
import { cn } from "@/lib/utils";
import {
  auditEntryTitle,
  auditFieldLabel,
  diffAuditPayloads,
  formatAuditValue,
} from "@/modules/audit/audit.diff";
import {
  auditActionLabel,
  auditActionTone,
  auditEntityLabel,
} from "@/modules/audit/audit.types";
import { AuditEntrySheet } from "./audit-entry-sheet";

/** Entry serializzata per il client: `createdAt` viaggia come ISO. */
export interface AuditEntryView {
  id: string;
  userId: string | null;
  userName: string | null;
  /** Canale della richiesta ("ui" | "api" | "mcp" | "support"); null sulle righe più vecchie. */
  channel: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

/** Raggruppa le entry per giornata (fuso Roma) mantenendo l'ordine ricevuto. */
function perGiorno(entries: AuditEntryView[]): { key: string; entries: AuditEntryView[] }[] {
  const gruppi: { key: string; entries: AuditEntryView[] }[] = [];
  for (const entry of entries) {
    const key = dayKeyInTz(new Date(entry.createdAt));
    const ultimo = gruppi[gruppi.length - 1];
    if (ultimo?.key === key) ultimo.entries.push(entry);
    else gruppi.push({ key, entries: [entry] });
  }
  return gruppi;
}

/**
 * Le chiavi "oggi"/"ieri" arrivano dal server: calcolarle qui le renderebbe
 * dipendenti dall'orologio del browser e a cavallo della mezzanotte
 * l'idratazione troverebbe un'intestazione diversa da quella renderizzata.
 */
function etichettaGiorno(key: string, oggi: string, ieri: string): string {
  if (key === oggi) return "Oggi";
  if (key === ieri) return "Ieri";
  return formatRome(new Date(`${key}T12:00:00Z`), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Anteprima della prima modifica: spesso evita di dover aprire il dettaglio. */
function anteprimaModifiche(entry: AuditEntryView, titolo: string | null) {
  const changes = diffAuditPayloads(entry.before, entry.after);
  if (changes.length === 0) return null;
  // La colonna accanto mostra già il nome dell'entità: ripeterlo qui
  // ("Spesa Hosting mensile · Descrizione: Hosting mensile") sprecherebbe
  // l'unica anteprima disponibile. Si passa alla modifica successiva.
  const prima =
    changes.find((c) => formatAuditValue(c.after) !== titolo) ?? changes[0];
  return {
    campo: auditFieldLabel(prima.field),
    kind: prima.kind,
    da: formatAuditValue(prima.before),
    a: formatAuditValue(prima.after),
    altre: changes.length - 1,
  };
}

/**
 * Gli id sono cuid da 25 caratteri: mostrarli interi mangerebbe la riga.
 * Si taglia in coda mantenendo la testa, che è la parte con cui si cerca;
 * gli id corti (dati importati, chiavi fisse come "settings") restano interi.
 */
function idBreve(entityId: string): string {
  return entityId.length > 12 ? `${entityId.slice(0, 10)}…` : entityId;
}

/**
 * Da quale porta è arrivata la scrittura. Si mostra solo quando NON è la UI:
 * il browser è il caso normale e un'etichetta su ogni riga sarebbe rumore,
 * mentre "questa modifica l'ha fatta un agente" è esattamente ciò che si
 * cerca guardando il registro. `null` sulle righe scritte prima del campo.
 */
const CANALE: Record<string, string> = { mcp: "connettore", api: "API", support: "supporto" };

function Autore({ entry }: { entry: AuditEntryView }) {
  // Senza utente ma con un nome: l'operatore del supporto (non e' un utente dell'azienda).
  const operatore = !entry.userId && entry.userName !== null;
  if (!entry.userId && !operatore) {
    return <span className="text-sm text-muted-foreground">Sistema</span>;
  }
  const nome = entry.userName ?? "Utente rimosso";
  const canale = operatore ? CANALE.support : entry.channel ? CANALE[entry.channel] : null;
  return (
    <span className="flex items-center gap-2">
      <span
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-micro font-semibold"
        style={userAvatarStyle(entry.userId ?? nome)}
      >
        {initials(nome)}
      </span>
      <span className="hidden min-w-0 flex-col sm:flex">
        <span className="truncate text-sm">{nome}</span>
        {canale ? (
          <span className="truncate text-xs leading-tight text-muted-foreground">
            via {canale}
          </span>
        ) : null}
      </span>
    </span>
  );
}

export function AuditLogTable({
  entries,
  todayKey,
  yesterdayKey,
}: {
  entries: AuditEntryView[];
  todayKey: string;
  yesterdayKey: string;
}) {
  const [aperta, setAperta] = useState<AuditEntryView | null>(null);

  if (entries.length === 0) {
    return (
      <p className="p-10 text-center text-sm text-muted-foreground">
        Nessuna operazione con questi filtri.
      </p>
    );
  }

  return (
    <>
      <Table className="**:data-[slot=table-cell]:px-4 **:data-[slot=table-head]:px-4">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-11 w-20 font-medium text-muted-foreground">Ora</TableHead>
            <TableHead className="h-11 w-40 font-medium text-muted-foreground">Chi</TableHead>
            <TableHead className="h-11 w-60 font-medium text-muted-foreground">Azione</TableHead>
            <TableHead className="hidden h-11 w-48 font-medium text-muted-foreground md:table-cell">
              Entità
            </TableHead>
            <TableHead className="hidden h-11 font-medium text-muted-foreground lg:table-cell">
              Modifiche
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {perGiorno(entries).map((gruppo) => (
            <GruppoGiorno
              key={gruppo.key}
              label={etichettaGiorno(gruppo.key, todayKey, yesterdayKey)}
              count={gruppo.entries.length}
            >
              {gruppo.entries.map((entry) => {
                const titolo = auditEntryTitle(entry);
                const modifiche = anteprimaModifiche(entry, titolo);
                return (
                  <TableRow
                    key={entry.id}
                    tabIndex={0}
                    role="button"
                    aria-label={`Dettaglio: ${auditActionLabel(entry.action)}`}
                    className="cursor-pointer border-border/60 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
                    onClick={() => setAperta(entry)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setAperta(entry);
                      }
                    }}
                  >
                    <TableCell className="py-3 align-middle text-sm tabular-nums text-muted-foreground">
                      {formatRome(new Date(entry.createdAt), {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <Autore entry={entry} />
                    </TableCell>
                    <TableCell className="py-3 align-middle">
                      <Badge
                        className={cn(
                          "border font-normal",
                          SOFT_TONE_CLASS[auditActionTone(entry.action)],
                        )}
                      >
                        {auditActionLabel(entry.action)}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden max-w-0 py-3 align-middle md:table-cell">
                      <span className="flex items-baseline gap-1.5">
                        <span className="shrink-0 text-sm">
                          {auditEntityLabel(entry.entityType)}
                        </span>
                        {/* Il nome quando lo snapshot ce l'ha, l'id solo come
                            ripiego: "Cliente ACME Srl" dice tutto, "Cliente
                            clx8k2…" obbliga ad aprire la entry. */}
                        {titolo ? (
                          <span className="truncate text-sm text-muted-foreground">{titolo}</span>
                        ) : (
                          <span className="font-mono text-xs text-muted-foreground">
                            {idBreve(entry.entityId)}
                          </span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="hidden max-w-0 py-3 align-middle lg:table-cell">
                      {modifiche ? (
                        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                          <span className="truncate">
                            <span className="text-foreground">{modifiche.campo}</span>
                            {": "}
                            {/* Su creazioni e cancellazioni il lato vuoto non
                                aggiunge niente: si mostra solo il valore che
                                esiste, altrimenti metà colonna sarebbe "—". */}
                            {modifiche.kind === "added" ? (
                              <span className="text-foreground">{modifiche.a}</span>
                            ) : modifiche.kind === "removed" ? (
                              <span className="line-through decoration-muted-foreground/50">
                                {modifiche.da}
                              </span>
                            ) : (
                              <>
                                <span className="line-through decoration-muted-foreground/50">
                                  {modifiche.da}
                                </span>
                                {" → "}
                                <span className="text-foreground">{modifiche.a}</span>
                              </>
                            )}
                          </span>
                          {modifiche.altre > 0 ? (
                            <span className="shrink-0 rounded bg-muted px-1.5 text-xs">
                              +{modifiche.altre}
                            </span>
                          ) : null}
                        </span>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </GruppoGiorno>
          ))}
        </TableBody>
      </Table>

      <AuditEntrySheet entry={aperta} onClose={() => setAperta(null)} />
    </>
  );
}

/** Riga-intestazione di giornata seguita dalle sue entry. */
function GruppoGiorno({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <>
      <TableRow className="hover:bg-transparent">
        <TableCell
          colSpan={5}
          className="bg-muted/40 py-1.5 text-xs font-medium text-muted-foreground first-letter:uppercase"
        >
          {label}
          <span className="ml-1.5 font-normal text-muted-foreground/70">· {count}</span>
        </TableCell>
      </TableRow>
      {children}
    </>
  );
}
