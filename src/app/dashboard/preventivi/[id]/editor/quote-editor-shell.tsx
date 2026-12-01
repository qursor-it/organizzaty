"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CollapsibleSection } from "@/app/dashboard/_components/collapsible-section";
import {
  useAutoSave,
  type AutoSaveOutcome,
} from "@/app/dashboard/_components/use-auto-save";
import { RichTextInput } from "@/components/editor/rich-text-input";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatusBadge } from "@/lib/status-badge";
import type { QuoteDocFontKey } from "@/lib/quote-doc/fonts";
import type { QuoteDocumentInput } from "@/lib/quote-doc/types";
import type {
  QuoteDocumentClient,
  QuoteWithLines,
} from "@/modules/quotes/quote.types";
import { updateQuoteDocumentAction } from "../../actions";
import { GenerateVersionButton } from "../version-actions";
import { ClausesEditor } from "./clauses-editor";
import {
  buildSaveRequest,
  computePreviewTotals,
  initialEditorState,
  previewLines,
  reconcileSavedIds,
  type ClauseTemplateOption,
  type QuoteEditorState,
} from "./editor-state";
import { PhaseListEditor } from "./phase-list-editor";
import { QuotePreview } from "./quote-preview";
import { SectionsEditor } from "./sections-editor";
import { TimelineEditor } from "./timeline-editor";
import { SaveIndicator } from "@/app/dashboard/_components/save-indicator";

/** Pausa di digitazione prima dell'autosalvataggio. */
const AUTOSAVE_DELAY_MS = 800;

const CONFLICT_MESSAGE = "Preventivo modificato altrove: ricarica";

/**
 * Vista affiancata sopra `lg`, a schede sotto: il media query in JS evita di
 * montare due volte lo stesso form (stessi id, due istanze TipTap) come
 * farebbe una doppia resa nascosta via CSS.
 */
function useSplitView(): boolean {
  const [split, setSplit] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)");
    const sync = () => setSplit(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);
  return split;
}

export function QuoteEditorShell({
  quote,
  client,
  brand,
  fontKey,
  issuer,
  clients,
  clauseTemplates,
  canManage,
}: {
  quote: QuoteWithLines;
  client: QuoteDocumentClient | null;
  brand: { name: string; logoUrl: string | null; website: string | null };
  fontKey: QuoteDocFontKey;
  /** Emittente per lo spazio firme dell'anteprima. */
  issuer: { name: string; signatureUrl: string | null } | null;
  clients: { id: string; name: string }[];
  /** Libreria clausole riutilizzabili: sorgente del selettore "Aggiungi clausola". */
  clauseTemplates: ClauseTemplateOption[];
  canManage: boolean;
}) {
  const [state, setState] = useState<QuoteEditorState>(() =>
    initialEditorState(quote),
  );
  const [conflict, setConflict] = useState(false);
  const splitView = useSplitView();

  // Token di concorrenza ottimistica: avanza SOLO con l'updatedAt restituito
  // dal salvataggio andato a buon fine, mai all'indietro (stesso schema del
  // dettaglio task). Un conflitto resta visibile e non viene mai risolto
  // sovrascrivendo in silenzio il lavoro di qualcun altro.
  const expectedUpdatedAtRef = useRef(quote.updatedAt.toISOString());
  const conflictRef = useRef(false);
  conflictRef.current = conflict;

  const latestRef = useRef(state);
  useEffect(() => {
    latestRef.current = state;
  });

  /**
   * Un salvataggio del documento. Estratta dall'hook perché serve anche fuori
   * dall'autosalvataggio: "Genera versione" deve poterla attendere (vedi
   * `flushBeforeVersion`).
   */
  async function saveDocument(): Promise<AutoSaveOutcome> {
    if (conflictRef.current) return { ok: false, error: CONFLICT_MESSAGE };
    const request = buildSaveRequest(
      latestRef.current,
      expectedUpdatedAtRef.current,
    );
    const result = await updateQuoteDocumentAction(quote.id, request.payload);
    if (result.success && result.updatedAt) {
      expectedUpdatedAtRef.current = result.updatedAt;
      // Fasi e clausole nuove ricevono l'id solo ora: senza riportarlo nello
      // stato il salvataggio successivo le rimanderebbe come nuove e il
      // diff-sync del repository cancellerebbe e ricreerebbe le righe ogni
      // volta. Si scrive SOLO il campo `id`: il testo è quello che l'utente
      // ha continuato a digitare mentre il salvataggio era in volo.
      const current = latestRef.current;
      const lines = reconcileSavedIds(
        current.lines,
        request.sentLineKeys,
        result.lines,
      );
      const clauses = reconcileSavedIds(
        current.clauses,
        request.sentClauseKeys,
        result.clauses,
      );
      if (lines !== current.lines || clauses !== current.clauses) {
        const next = { ...current, lines, clauses };
        latestRef.current = next;
        setState(next);
      }
    }
    if (result.conflict) setConflict(true);
    return { ok: Boolean(result.success), error: result.error };
  }

  const autoSave = useAutoSave(saveDocument, { delayMs: AUTOSAVE_DELAY_MS });
  // `saveNow` per le scelte discrete (cliente, date), `saveSoon` per ciò che
  // si scrive: salvare a ogni tasto sarebbe una richiesta per carattere.
  const { flush, saveNow, saveSoon } = autoSave;

  /**
   * Salvataggio forzato prima di generare una versione.
   *
   * La versione fotografa il DATABASE, non lo stato locale: se l'utente preme
   * "Genera versione" mentre l'ultima frase digitata è ancora in attesa del
   * debounce, quella frase non finirebbe nel documento congelato. Quindi si
   * annulla il salvataggio in attesa, se ne fa uno completo e solo se riesce
   * si procede. In conflitto non si salva né si genera: il documento sul
   * server è di qualcun altro, e congelarlo di nascosto sarebbe peggio.
   *
   * Passa dalla coda dell'autosalvataggio (`flush`): un salvataggio lanciato
   * a fianco, col token di concorrenza non ancora aggiornato, finiva in un
   * falso conflitto che bloccava l'editor.
   */
  function flushBeforeVersion(): Promise<AutoSaveOutcome> {
    return flush();
  }

  function patch(values: Partial<QuoteEditorState>, immediate = false) {
    // `latestRef` si aggiorna PRIMA del re-render: `saveNow` parte dentro
    // l'handler, quando lo stato React porta ancora il valore precedente
    // (stessa ragione del `patch` di saveNow in use-auto-save.ts).
    const next = { ...latestRef.current, ...values };
    latestRef.current = next;
    setState(next);
    if (immediate) saveNow();
    else saveSoon();
  }

  /**
   * Anagrafica completa del cliente SELEZIONATO, o `null` se nel frattempo si è
   * scelto un altro cliente: indirizzo, partita IVA e logo arrivano dal server
   * e valgono solo per il cliente caricato con la pagina.
   */
  const loadedClient = useMemo(
    () => (client && client.id === state.clientId ? client : null),
    [client, state.clientId],
  );

  /**
   * Blocco cliente dell'anteprima: l'anagrafica completa (indirizzo, partita
   * IVA, logo) arriva dal server, quindi vale finché il cliente selezionato è
   * quello caricato. Cambiandolo si mostra il solo nome dalla lista — senza
   * indirizzo e senza logo — fino al prossimo caricamento della pagina.
   */
  const previewClient = useMemo(() => {
    if (loadedClient) return loadedClient;
    const option = clients.find((c) => c.id === state.clientId);
    return option ? { name: option.name } : null;
  }, [clients, loadedClient, state.clientId]);

  /**
   * Totali dell'anteprima ricalcolati nel browser dalle fasi in lavorazione.
   * Non sono una seconda implementazione dei totali: `computePreviewTotals`
   * riusa `computeDocumentTotals`, la stessa funzione del service. Sconto di
   * testata, aliquota e regime restano quelli salvati — l'editor non li tocca.
   */
  const totals = useMemo(
    () => computePreviewTotals(state.lines, quote),
    [quote, state.lines],
  );

  const previewInput: QuoteDocumentInput = useMemo(
    () => ({
      quote: {
        number: quote.number,
        title: state.title || null,
        subtitle: state.subtitle || null,
        subject: state.subject || null,
        introHtml: state.introHtml || null,
        currency: quote.currency,
        issueDate: state.issueDate || null,
        validUntil: state.validUntil || null,
        subtotalAmount: totals.subtotalAmount,
        discountAmount: totals.discountAmount,
        taxRate: totals.taxRate,
        taxAmount: totals.taxAmount,
        marcaDaBolloApplied: totals.marcaDaBolloApplied,
        marcaDaBolloAmount: totals.marcaDaBolloAmount,
        totalAmount: totals.totalAmount,
        templateId: quote.templateId,
        timelineItems: state.timelineItems.map((item) => ({
          label: item.label,
          period: item.period,
        })),
        sectionsConfig: state.sectionsConfig.map((section, position) => ({
          key: section.key,
          title: section.title,
          enabled: section.enabled,
          position,
          contentHtml: section.contentHtml,
        })),
        lines: previewLines(state.lines),
        clauses: state.clauses.map((clause, position) => ({
          position,
          title: clause.title,
          bodyHtml: clause.bodyHtml,
        })),
      },
      client: previewClient,
      brand,
      issuer,
    }),
    [brand, issuer, previewClient, quote, state, totals],
  );

  /**
   * Aggiornamento di una lista del documento. Gli editor di lista mandano una
   * FUNZIONE invece del nuovo array: applicata qui allo stato più recente, non
   * risente delle callback "congelate" al primo render (vedi il commento in
   * `PhaseListEditor`).
   */
  function patchList<K extends "lines" | "timelineItems" | "sectionsConfig" | "clauses">(
    field: K,
    update: (prev: QuoteEditorState[K]) => QuoteEditorState[K],
    immediate?: boolean,
  ) {
    const prev = latestRef.current[field];
    const next = update(prev);
    if (next === prev) return;
    patch({ [field]: next } as Partial<QuoteEditorState>, immediate);
  }

  const disabled = !canManage;
  const form = (
    <div className="space-y-3">
      <CollapsibleSection title="Generale" defaultOpen>
        <QuoteGeneralForm
          state={state}
          clients={clients}
          client={loadedClient}
          disabled={disabled}
          onChange={patch}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Fasi"
        subtitle="Il corpo del preventivo: cosa si fa, in che ordine, a quanto."
        defaultOpen
      >
        <PhaseListEditor
          phases={state.lines}
          currency={quote.currency}
          disabled={disabled}
          onChange={(update, immediate) => patchList("lines", update, immediate)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Tempistiche"
        subtitle="Tappe e periodi, come li legge il cliente."
      >
        <TimelineEditor
          items={state.timelineItems}
          disabled={disabled}
          onChange={(update, immediate) =>
            patchList("timelineItems", update, immediate)
          }
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Clausole"
        subtitle="Copiate dalla libreria e adattabili su questo preventivo."
      >
        <ClausesEditor
          clauses={state.clauses}
          templates={clauseTemplates}
          disabled={disabled}
          onChange={(update, immediate) => patchList("clauses", update, immediate)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Sezioni opzionali"
        subtitle="Perimetro, garanzia, note di coda e sezioni scritte da te."
      >
        <SectionsEditor
          sections={state.sectionsConfig}
          disabled={disabled}
          onChange={(update, immediate) =>
            patchList("sectionsConfig", update, immediate)
          }
        />
      </CollapsibleSection>
    </div>
  );
  const preview = <QuotePreview input={previewInput} fontKey={fontKey} />;

  return (
    <div data-full-width className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button asChild variant="ghost" size="sm" className="-ml-2">
            <Link href={`/dashboard/preventivi/${quote.id}`}>
              <ArrowLeft className="size-4" />
              Dettaglio
            </Link>
          </Button>
          <h1 className="truncate text-lg font-semibold tracking-tight">{quote.number}</h1>
          <StatusBadge kind="quote" value={quote.status} />
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator status={autoSave.status} error={autoSave.error} onRetry={saveNow} />
          {canManage ? (
            <GenerateVersionButton
              quoteId={quote.id}
              // Con un salvataggio in volo o un conflitto aperto non si
              // congela niente: nel primo caso si aspetta che il database sia
              // allineato, nel secondo il documento non è più nostro.
              disabled={autoSave.status === "saving" || conflict}
              beforeGenerate={flushBeforeVersion}
            />
          ) : null}
        </div>
      </header>

      {conflict ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
        >
          <span>
            {CONFLICT_MESSAGE}. Le modifiche non salvate restano in questa pagina:
            copiale prima di ricaricare.
          </span>
          {/* Ricaricamento completo: `router.refresh()` non azzera lo stato
              del conflitto né il token, e l'editor restava bloccato. */}
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Ricarica
          </Button>
        </div>
      ) : null}

      {!canManage ? (
        <p className="rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          Sola lettura: non hai il permesso di modificare questo preventivo.
        </p>
      ) : null}

      {splitView ? (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-6">
          <div className="min-w-0">{form}</div>
          {/* L'anteprima resta in vista mentre il modulo scorre. */}
          <div className="sticky top-4 min-w-0 self-start overflow-y-auto rounded-lg border bg-muted/30 p-4 lg:max-h-[calc(100vh-7rem)]">
            {preview}
          </div>
        </div>
      ) : (
        <Tabs defaultValue="editor">
          <TabsList>
            <TabsTrigger value="editor">Editor</TabsTrigger>
            <TabsTrigger value="anteprima">Anteprima</TabsTrigger>
          </TabsList>
          <TabsContent value="editor">{form}</TabsContent>
          <TabsContent value="anteprima">
            <div className="rounded-lg border bg-muted/30 p-3">{preview}</div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

/**
 * Sezione "Generale" del documento. I campi di testo salvano alla pausa di
 * digitazione, le scelte discrete (cliente, date) subito.
 *
 * L'editor manda sempre lo stato completo, quindi per i campi del documento
 * `updateQuoteDocumentSchema` tratta la stringa vuota come "azzera" (null):
 * un campo svuotato qui sparisce anche dal database, non solo dall'anteprima.
 */
function QuoteGeneralForm({
  state,
  clients,
  client,
  disabled,
  onChange,
}: {
  state: QuoteEditorState;
  clients: { id: string; name: string }[];
  /** Cliente caricato dal server, solo se è ancora quello selezionato. */
  client: QuoteDocumentClient | null;
  disabled: boolean;
  onChange: (values: Partial<QuoteEditorState>, immediate?: boolean) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="quote-title">Titolo</Label>
        <Input
          id="quote-title"
          value={state.title}
          disabled={disabled}
          placeholder="Es. Portale clienti"
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="quote-subtitle">Sottotitolo</Label>
        <Input
          id="quote-subtitle"
          value={state.subtitle}
          disabled={disabled}
          placeholder="Es. Proposta di sviluppo"
          onChange={(e) => onChange({ subtitle: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="quote-subject">Oggetto</Label>
        <Input
          id="quote-subject"
          value={state.subject}
          disabled={disabled}
          placeholder="Di cosa parla il preventivo"
          onChange={(e) => onChange({ subject: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="quote-client">Cliente</Label>
        <Combobox
          id="quote-client"
          value={state.clientId}
          disabled={disabled}
          onValueChange={(value) => onChange({ clientId: value }, true)}
          options={clients.map((c) => ({ value: c.id, label: c.name }))}
          placeholder="Seleziona…"
          searchPlaceholder="Cerca cliente…"
          className="w-full"
        />
        <ClientLogoHint client={client} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="quote-issue-date">Data</Label>
          <Input
            id="quote-issue-date"
            type="date"
            value={state.issueDate}
            disabled={disabled}
            onChange={(e) => onChange({ issueDate: e.target.value }, true)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="quote-valid-until">Valido fino al</Label>
          <Input
            id="quote-valid-until"
            type="date"
            value={state.validUntil}
            disabled={disabled}
            onChange={(e) => onChange({ validUntil: e.target.value }, true)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Introduzione</Label>
        <RichTextInput
          value={state.introHtml}
          editable={!disabled}
          ariaLabel="Introduzione del preventivo"
          placeholder="Apertura del documento: contesto, obiettivi, ringraziamenti…"
          onChange={(html) => onChange({ introHtml: html })}
        />
      </div>
    </div>
  );
}

/**
 * Logo del cliente accanto al selettore: sola lettura.
 *
 * Il logo è un dato dell'anagrafica, non del preventivo — si carica e si
 * rimuove dalla scheda cliente, e qui si mostra solo per far vedere cosa
 * finirà in testata al documento. Come per l'indirizzo, vale il cliente
 * caricato con la pagina: dopo un cambio nel selettore non c'è nulla da
 * mostrare finché non si ricarica.
 */
function ClientLogoHint({ client }: { client: QuoteDocumentClient | null }) {
  if (!client) return null;
  return (
    <div className="flex items-center gap-3 pt-1">
      <div className="flex h-10 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background p-1">
        {client.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={client.logoUrl}
            alt={`Logo di ${client.name}`}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="text-xs text-muted-foreground">Nessun logo</span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Il logo si gestisce dalla{" "}
        <Link
          href={`/dashboard/clienti/${client.id}`}
          className="underline hover:no-underline"
        >
          scheda cliente
        </Link>
        .
      </p>
    </div>
  );
}
