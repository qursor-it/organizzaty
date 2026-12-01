import { z } from "zod";
import { QuoteStatus } from "@/generated/prisma/client";
import { markdownToHtml } from "@/lib/collab/markdown";
import { ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import { QUOTE_DOC_SECTION_LABELS } from "@/lib/quote-doc/view-model";
import {
  type AgentToolDef,
  giorno,
  nomiPerTask,
  nomiUtenti,
  risolviAssegnatario,
  tool,
} from "./agent.toolkit";
import { canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { listInvoiceQuoteIds } from "@/modules/invoices/invoice.service";
import { canManageQuotes, canReadQuotes } from "@/modules/quotes/quote.permissions";
import { getSettings } from "@/modules/settings/settings.service";
import {
  changeQuoteStatus,
  createQuote,
  deleteDraftQuote,
  generateQuotePdfDocument,
  getQuote,
  linesAsComputableInput,
  listQuotes,
  updateQuote,
  updateQuoteAttribution,
  updateQuoteDocument,
  updateQuoteTexts,
} from "@/modules/quotes/quote.service";
import { sectionKeySchema } from "@/modules/quotes/quote.schema";
import {
  QUOTE_TEMPLATE_LEGACY,
  type QuoteSectionConfig,
  type QuoteWithLines,
} from "@/modules/quotes/quote.types";

/**
 * Gruppo PREVENTIVI del registro dei tool dell'agente (regole generali in
 * testa a agent.tools.ts, attrezzi condivisi in agent.toolkit.ts).
 *
 * I preventivi erano rimasti fuori dal registro per prudenza — sono documenti
 * con immutabilità (gli accettati si toccano solo da admin), transizioni di
 * stato guardate e audit obbligatorio. L'inclusione è stata approvata perché
 * quelle protezioni non stanno qui: vivono in quote.service.ts
 * (`assertCanModifyAcceptedQuote`, `QUOTE_TRANSITIONS`, `writeAuditLog`,
 * `recordTimelineEvent`) e valgono per chiunque chiami, agente compreso.
 * Questi tool sono adattatori sottili: validano l'input del modello, passano
 * l'`actor` e proiettano una risposta compatta. Nessuna regola di dominio
 * viene ricopiata qui — al massimo raccontata nelle descrizioni, che sono il
 * meccanismo con cui il modello evita la mossa illegale al giro prima.
 *
 * Doppio cancello, come per gli altri gruppi economici: le letture si offrono
 * con `quotes: read`, scritture e cancellazione con il gate di scrittura
 * dell'agente E `quotes: manage`.
 */

const GIORNO_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Oltre questa soglia note e termini vengono troncati: non devono mangiarsi il contesto. */
const TESTO_MAX = 600;

/**
 * `notes`/`terms` sono campi rich-text collaborativi (HTML): al modello
 * servono le parole, non i tag. Stessa degradazione dell'anteprima note in
 * agent.tools.ts, qui con troncamento perché sono blocchi lunghi.
 */
function testo(html: string | null, max = TESTO_MAX): string | null {
  if (!html) return null;
  const piatto = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!piatto) return null;
  return piatto.length > max ? `${piatto.slice(0, max)}… [troncato]` : piatto;
}

/** Tetto dei testi del documento: più lunghi di così non servono a capire cosa c'è scritto. */
const TESTO_DOCUMENTO_MAX = 1500;

/** Parti del documento dell'editor che `leggi_preventivo` aggiunge alla testata. */
function documentoPreventivo(q: QuoteWithLines) {
  return {
    sottotitolo: q.subtitle,
    oggetto: q.subject,
    introduzione: testo(q.introHtml, TESTO_DOCUMENTO_MAX),
    tempistiche: q.timelineItems,
    sezioni: [...q.sectionsConfig]
      .sort((a, b) => a.position - b.position)
      .map((s) => ({
        chiave: s.key,
        titolo: s.title ?? QUOTE_DOC_SECTION_LABELS[s.key] ?? s.key,
        attiva: s.enabled,
        testo: testo(s.contentHtml ?? null, TESTO_DOCUMENTO_MAX),
      })),
    clausole: [...q.clauses]
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ id: c.id, titolo: c.title, testo: testo(c.bodyHtml, TESTO_DOCUMENTO_MAX) })),
  };
}

const STATI_DESCRIZIONE =
  "Stato del preventivo: draft, sent, accepted, invoiced, rejected, expired, cancelled";

const listaPreventiviInput = z.object({
  clientId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo i preventivi di questo cliente (id da `cerca` o scheda_cliente)"),
  status: z.nativeEnum(QuoteStatus).optional().describe(`Filtra per stato. ${STATI_DESCRIZIONE}`),
  search: z.string().optional().describe("Ricerca libera su numero, titolo e nome del cliente"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaPreventiviTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_preventivi",
    kind: "read",
    description:
      "Elenca i preventivi, dal più recente, con numero, cliente, stato e totale. Filtri per " +
      "cliente, stato e testo (numero/titolo/cliente). Usalo per domande su quanti/quali " +
      "preventivi ci sono o per trovare l'id da passare a leggi_preventivo; per righe, note e " +
      "totali di UNO solo usa leggi_preventivo. Il campo `totale` dice quanti sono in tutto: " +
      "se supera le righe restituite, dillo all'utente.",
    inputSchema: listaPreventiviInput,
    execute: async (input) => {
      const q = listaPreventiviInput.parse(input);
      const result = await listQuotes(actor, {
        clientId: q.clientId,
        status: q.status,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      const nomi = await nomiPerTask(actor);
      return {
        totale: result.total,
        preventivi: result.items.map((p) => ({
          id: p.id,
          numero: p.number,
          titolo: p.title,
          cliente: nomi.cliente.get(p.clientId) ?? null,
          stato: p.status,
          totale: p.totalAmount,
          valuta: p.currency,
          // La data di emissione non è nella proiezione di lista del
          // repository (solo `validUntil`): sta in leggi_preventivo.
          validoFino: giorno(p.validUntil),
        })),
      };
    },
  });

/** Quanti preventivi accettati analizza il confronto (limite di una pagina). */
const CONFRONTO_MAX = 100;

const preventiviSenzaFatturaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "preventivi_senza_fattura",
    kind: "read",
    description:
      "I preventivi ACCETTATI che non hanno ancora nessuna fattura collegata: il confronto " +
      "lo fa il database, non incrociare a mano liste di id. Riporta numero, titolo, " +
      "cliente, totale e validità. Se `troncato` è true ha analizzato solo i primi " +
      `${CONFRONTO_MAX} accettati: dillo all'utente.`,
    inputSchema: z.object({}),
    execute: async () => {
      const [preventivi, quoteIdsConFattura, nomi] = await Promise.all([
        listQuotes(actor, { status: QuoteStatus.accepted, page: 1, pageSize: CONFRONTO_MAX }),
        listInvoiceQuoteIds(actor),
        nomiPerTask(actor),
      ]);
      const conFattura = new Set(quoteIdsConFattura);
      const senza = preventivi.items.filter((p) => !conFattura.has(p.id));
      return {
        totaleAccettati: preventivi.total,
        senzaFattura: senza.length,
        troncato: preventivi.total > preventivi.items.length,
        preventivi: senza.map((p) => ({
          id: p.id,
          numero: p.number,
          titolo: p.title,
          cliente: nomi.cliente.get(p.clientId) ?? null,
          totale: p.totalAmount,
          valuta: p.currency,
          validoFino: giorno(p.validUntil),
        })),
      };
    },
  });

const leggiPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
});const leggiPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_preventivo",
    kind: "read",
    description:
      "Il contenuto completo di un preventivo: testata (numero, cliente, stato, date), " +
      "emittente e creatore (id e nome), righe una per una e totali già calcolati " +
      "(imponibile, IVA, totale). Usalo quando servono le voci o gli importi di dettaglio, che " +
      "lista_preventivi non porta. I totali arrivano dal documento: non ricalcolarli e non " +
      "sommarli tu. `origineIva` dice perché l'aliquota è quella: regime_emittente (emittente " +
      "forfettario: IVA 0 per regime), impostazioni (uguale al default aziendale) o esplicita " +
      "(scelta per questo preventivo). Le note e i termini sono troncati se lunghi; " +
      "`noteETerminiNelDocumento` dice se compaiono nel documento/PDF: per i preventivi " +
      "dell'editor NO (per quello servono sezioni e clausole), per i legacy le note sì e i " +
      "termini no. " +
      "Per i preventivi dell'editor porta anche `documento` (introduzione, tempistiche, sezioni, " +
      "clausole con i loro id) e l'id di ogni fase: servono a compila_preventivo. I testi lunghi " +
      "arrivano troncati ([troncato]): non riscriverli partendo da lì.",
    inputSchema: leggiPreventivoInput,
    execute: async (input) => {
      const { id } = leggiPreventivoInput.parse(input);
      const q = await getQuote(actor, id);
      const [nomi, utenti, settings] = await Promise.all([
        nomiPerTask(actor),
        nomiUtenti([q.issuedByUserId, ...(q.createdById ? [q.createdById] : [])]),
        getSettings(),
      ]);
      const ultimoPdf = q.pdfs.at(0);
      const editor = q.templateId !== QUOTE_TEMPLATE_LEGACY;
      return {
        id: q.id,
        numero: q.number,
        titolo: q.title,
        cliente: nomi.cliente.get(q.clientId) ?? null,
        emittente: { id: q.issuedByUserId, nome: utenti.get(q.issuedByUserId) ?? null },
        creatore: q.createdById
          ? { id: q.createdById, nome: utenti.get(q.createdById) ?? null }
          : null,
        progetto: q.projectId ? (nomi.progetto.get(q.projectId) ?? null) : null,
        stato: q.status,
        emesso: giorno(q.issueDate),
        validoFino: giorno(q.validUntil),
        accettato: giorno(q.acceptedAt),
        rifiutato: giorno(q.rejectedAt),
        righe: q.lines.map((l) => ({
          id: l.id,
          titolo: l.title,
          sottotitolo: l.subtitle,
          deliverable: l.deliverable,
          giornate: l.effortDays,
          descrizione: testo(l.descriptionHtml ?? l.description, TESTO_DOCUMENTO_MAX),
          quantita: l.quantity,
          prezzoUnitario: l.unitPrice,
          iva: l.taxRate,
          sconto: l.discountAmount,
          totaleRiga: l.lineTotal,
        })),
        // Contributo previdenziale e marca da bollo non si applicano ai
        // preventivi (vedi computeQuote in quote.service.ts): restano a 0 e
        // fuori dalla proiezione.
        totali: {
          imponibile: q.subtotalAmount,
          sconto: q.discountAmount,
          aliquotaIva: q.taxRate,
          origineIva:
            q.issuerTaxRegime === "forfettario"
              ? "regime_emittente"
              : q.taxRate === settings.quoteDefaultTaxRate
                ? "impostazioni"
                : "esplicita",
          iva: q.taxAmount,
          totale: q.totalAmount,
          valuta: q.currency,
        },
        note: testo(q.notes),
        termini: testo(q.terms),
        // I preventivi dell'editor non stampano note e termini (si usano
        // sezioni e clausole); il PDF legacy disegna le note ma non i termini.
        noteETerminiNelDocumento: editor
          ? { note: false, termini: false }
          : { note: true, termini: false },
        // Solo gli estremi dell'ultima versione: il file non passa da qui.
        pdf: ultimoPdf ? { versione: ultimoPdf.version, file: ultimoPdf.fileName } : null,
        documento: q.templateId === QUOTE_TEMPLATE_LEGACY ? null : documentoPreventivo(q),
      };
    },
  });

/* ── Scritture. I service rifanno i loro controlli (permesso `manage`,
      immutabilità degli accettati, transizioni ammesse, audit): il registro
      decide cosa OFFRIRE al modello, non cosa è permesso. ── */

const rigaInput = z.object({
  title: z.string().min(1).max(5000).describe("Voce della riga (es. 'Sviluppo landing page')"),
  description: z.string().max(5000).optional().describe("Dettaglio della voce, se serve"),
  quantity: z.coerce
    .number()
    .positive()
    .describe("Quantità: deve essere maggiore di 0 (es. ore, giornate, pezzi)"),
  unitPrice: z.coerce
    .number()
    .min(0)
    .describe("Prezzo unitario in EUR: mai negativo (0 ammesso per le voci incluse/gratuite)"),
  taxRate: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Aliquota IVA della riga in percentuale (default 0: l'IVA la porta la testata)"),
  discountAmount: z.coerce
    .number()
    .min(0)
    .optional()
    .describe("Sconto sulla riga in EUR (default 0)"),
});

/** Campi di testata comuni a creazione e modifica. */
const testataCampi = {
  title: z.string().min(1).max(300).optional().describe("Oggetto del preventivo (es. 'Restyling sito')"),
  projectId: z.string().min(1).optional().describe("Progetto collegato (id da lista_progetti)"),
  issueDate: z.string().regex(GIORNO_ISO).optional().describe("Data di emissione YYYY-MM-DD"),
  validUntil: z
    .string()
    .regex(GIORNO_ISO)
    .optional()
    .describe("Valido fino a YYYY-MM-DD (default: emissione + validità da impostazioni)"),
  notes: z.string().max(5000).optional().describe("Note per il cliente (testo semplice)"),
  terms: z.string().max(5000).optional().describe("Termini e condizioni (testo semplice)"),
  discountAmount: z.coerce
    .number()
    .min(0)
    .optional()
    .describe("Sconto a livello documento in EUR (default 0)"),
  taxRate: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "Aliquota IVA del documento in percentuale: ometterla usa il default delle impostazioni " +
        "(in regime forfettario l'IVA resta comunque 0)",
    ),
};

const creaPreventivoInput = z.object({
  clientId: z.string().min(1).describe("Cliente del preventivo (id da `cerca`)"),
  issuedByUserId: z
    .string()
    .min(1)
    .optional()
    .describe("Emittente (id da lista_utenti, o \"me\"). Omesso: l'utente corrente"),
  createdById: z
    .string()
    .min(1)
    .optional()
    .describe("Creatore (id da lista_utenti, o \"me\"). Omesso: l'utente corrente"),
  ...testataCampi,
  lines: z
    .array(rigaInput)
    .min(1)
    .describe("Righe del preventivo: almeno una. I totali si calcolano da qui, non passarli tu"),
});

const creaPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_preventivo",
    kind: "write",
    description:
      "Crea un preventivo per un cliente (nasce in stato draft). Usalo SOLO quando l'utente " +
      "chiede esplicitamente di preparare un preventivo, e solo con righe e prezzi che ha " +
      "indicato lui: non inventare voci né importi. Serve l'id del cliente (da `cerca`). " +
      "Il numero del documento è riservato automaticamente dal sistema: riportalo nel testo " +
      "insieme al totale. I totali li calcola il documento dalle righe, tu non sommare nulla. " +
      "Emittente e creatore sono di default l'utente corrente (\"me\" lo indica esplicitamente). " +
      "Intestare il preventivo a un ALTRO utente (id da lista_utenti) è riservato a owner, " +
      "amministratori e al connettore (account di servizio, che deve chiedere chi parla); un " +
      "membro può intestarlo solo a sé. Il regime fiscale dell'emittente decide l'IVA: se è " +
      "forfettario l'IVA resta 0.",
    inputSchema: creaPreventivoInput,
    execute: async (input) => {
      const q = creaPreventivoInput.parse(input);
      const p = await createQuote(actor, {
        ...q,
        // Default: l'utente corrente. Dal connettore l'utente è l'account di
        // servizio, quindi la persona vera va nominata (id da lista_utenti).
        issuedByUserId: risolviAssegnatario(actor, q.issuedByUserId) ?? actor.id,
        createdById: risolviAssegnatario(actor, q.createdById),
      });
      return {
        creato: {
          id: p.id,
          numero: p.number,
          titolo: p.title,
          stato: p.status,
          totale: p.totalAmount,
          valuta: p.currency,
          validoFino: giorno(p.validUntil),
        },
      };
    },
  });

const aggiornaPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
  clientId: z.string().min(1).optional().describe("Nuovo cliente (id da `cerca`)"),
  ...testataCampi,
  lines: z
    .array(rigaInput)
    .min(1)
    .optional()
    .describe(
      "Righe nuove: SOSTITUISCONO in blocco tutte quelle attuali (non si aggiunge una riga " +
        "sola). Per ritoccarne una, leggi prima il preventivo e rimanda l'elenco completo. " +
        "Ometti il campo per lasciare le righe come sono",
    ),
});

const aggiornaPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_preventivo",
    kind: "write",
    description:
      "Modifica un preventivo LEGACY (form classico): testata (titolo, cliente, date, note, " +
      "termini, sconto, IVA) e/o righe. Passa SOLO i campi da cambiare, il resto resta com'è. " +
      "I preventivi dell'editor del documento (tutti quelli nuovi) qui vengono rifiutati: per " +
      "quelli usa compila_preventivo. ATTENZIONE: i " +
      "preventivi in stato accepted sono modificabili solo da un amministratore — se l'utente " +
      "non lo è, proponi piuttosto un preventivo nuovo invece di insistere. Lo stato NON si " +
      "cambia qui: usa cambia_stato_preventivo. Riporta nel testo cosa hai cambiato e il nuovo " +
      "totale.",
    inputSchema: aggiornaPreventivoInput,
    execute: async (input) => {
      const { id, ...campi } = aggiornaPreventivoInput.parse(input);
      const esistente = await getQuote(actor, id);
      /* updateQuote sostituisce testata e righe in blocco (updateQuoteSchema
         richiede clientId e almeno una riga, e i campi omessi tornerebbero al
         loro default: sconto 0, IVA da impostazioni): l'effetto "parziale" si
         ottiene ricomponendo qui i campi non passati da quelli attuali.
         Le date restano fuori quando assenti — il service tiene già quelle
         esistenti — e `issuedByUserId` non si passa mai: l'emittente del
         documento non diventa chi lo modifica. */
      const p = await updateQuote(actor, id, {
        clientId: campi.clientId ?? esistente.clientId,
        projectId: campi.projectId ?? esistente.projectId ?? undefined,
        title: campi.title ?? esistente.title ?? undefined,
        issueDate: campi.issueDate,
        validUntil: campi.validUntil,
        notes: campi.notes ?? esistente.notes ?? undefined,
        terms: campi.terms ?? esistente.terms ?? undefined,
        discountAmount: campi.discountAmount ?? esistente.discountAmount,
        taxRate: campi.taxRate ?? esistente.taxRate,
        lines:
          campi.lines ??
          esistente.lines.map((l) => ({
            title: l.title,
            description: l.description ?? undefined,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRate: l.taxRate,
            discountAmount: l.discountAmount,
          })),
      });
      return {
        aggiornato: {
          id: p.id,
          numero: p.number,
          titolo: p.title,
          stato: p.status,
          totale: p.totalAmount,
          valuta: p.currency,
        },
      };
    },
  });

const cambiaStatoPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
  status: z.nativeEnum(QuoteStatus).describe(`Nuovo stato. ${STATI_DESCRIZIONE}`),
});

const cambiaStatoPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "cambia_stato_preventivo",
    kind: "write",
    description:
      "Cambia lo stato di un preventivo. Usalo SOLO quando l'utente lo chiede esplicitamente " +
      "(es. 'segna come inviato', 'il cliente ha accettato'). Il flusso ammesso, un passo per " +
      "volta: draft → sent, accepted o cancelled; sent → accepted, rejected, expired, draft o " +
      "cancelled; accepted → invoiced, sent o cancelled; invoiced → solo accepted (storno); " +
      "rejected o expired → draft o sent; cancelled → draft. Quindi niente salti: un draft non " +
      "si rifiuta e non si fattura direttamente, prima va inviato. Di norma `invoiced` lo " +
      "imposta la creazione della fattura dal preventivo, non questo tool. Il cambio finisce " +
      "in audit e in timeline del cliente.",
    inputSchema: cambiaStatoPreventivoInput,
    execute: async (input) => {
      const { id, status } = cambiaStatoPreventivoInput.parse(input);
      const p = await changeQuoteStatus(actor, id, { status });
      return { aggiornato: { id: p.id, numero: p.number, stato: p.status } };
    },
  });

const cambiaAttribuzioneInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
  issuedByUserId: z
    .string()
    .min(1)
    .optional()
    .describe("Nuovo emittente (id da lista_utenti, o \"me\")"),
  createdById: z
    .string()
    .min(1)
    .optional()
    .describe("Nuovo creatore (id da lista_utenti, o \"me\")"),
});

const cambiaAttribuzionePreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "cambia_attribuzione_preventivo",
    kind: "write",
    description:
      "Cambia l'emittente e/o il creatore di un preventivo (qualunque tipo), passando gli id " +
      "utente da lista_utenti (\"me\" = l'utente corrente). Passa solo ciò che cambi. Intestare " +
      "a un ALTRO utente è riservato a owner, amministratori e al connettore; un membro può " +
      "intestare solo a sé. Cambiare l'emittente può cambiare il regime fiscale e quindi IVA e " +
      "totale: se prima era forfettario (IVA 0 per regime) e il nuovo non lo è, l'aliquota " +
      "torna al default delle impostazioni; se il nuovo è forfettario l'IVA va a 0; altrimenti " +
      "l'aliquota resta. Riporta IVA e totale nel testo. Sugli accettati serve un " +
      "amministratore. Il cambio finisce in audit.",
    inputSchema: cambiaAttribuzioneInput,
    execute: async (input) => {
      const { id, ...campi } = cambiaAttribuzioneInput.parse(input);
      const p = await updateQuoteAttribution(actor, id, {
        ...(campi.issuedByUserId !== undefined
          ? { issuedByUserId: risolviAssegnatario(actor, campi.issuedByUserId) }
          : {}),
        ...(campi.createdById !== undefined
          ? { createdById: risolviAssegnatario(actor, campi.createdById) }
          : {}),
      });
      return {
        aggiornato: {
          id: p.id,
          numero: p.number,
          emittente: p.issuedByUserId,
          creatore: p.createdById,
          aliquotaIva: p.taxRate,
          totale: p.totalAmount,
          valuta: p.currency,
        },
      };
    },
  });

const generaPdfPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
});

const generaPdfPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "genera_pdf_preventivo",
    kind: "write",
    description:
      "Genera e archivia una nuova versione PDF del preventivo. Usalo SOLO quando l'utente " +
      "chiede il PDF: ogni chiamata crea una versione in più, non rigenerarlo per controllare. " +
      "Restituisce solo gli estremi del file (numero, versione, nome): il documento si scarica " +
      "dalla pagina del preventivo, da qui non passa. Sui preventivi già accettati la " +
      "rigenerazione è riservata agli amministratori.",
    inputSchema: generaPdfPreventivoInput,
    execute: async (input) => {
      const { id } = generaPdfPreventivoInput.parse(input);
      // Il numero del documento serve per dire a COSA appartiene il PDF: il
      // record del service porta i soli metadati del file.
      const preventivo = await getQuote(actor, id);
      const pdf = await generateQuotePdfDocument(actor, id);
      return { pdf: { preventivo: preventivo.number, versione: pdf.version, file: pdf.fileName } };
    },
  });

/* ── Eliminazione: solo le bozze mai uscite (il service rifiuta tutto ciò che
      ha una storia commerciale). Soft delete. È l'unica cancellazione del registro. ── */

const eliminaPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (da `cerca` o lista_preventivi)"),
});

const eliminaPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "elimina_preventivo",
    kind: "write",
    description:
      "Elimina una BOZZA mai usata (soft delete: sparisce dalle liste, resta nel database). " +
      "Funziona solo se il preventivo è in stato draft, non ha PDF né versioni generate e non è " +
      "mai stato inviato o cambiato di stato; altrimenti viene rifiutato e per chiuderlo si " +
      "usa cambia_stato_preventivo (cancelled, rejected, expired): tiene la storia commerciale " +
      "del cliente. Usalo SOLO su richiesta esplicita dell'utente. Il numero NON viene " +
      "riutilizzato: nella sequenza resta un buco, registrato nell'audit insieme al numero. " +
      "Riporta poi nel testo numero e titolo di quello eliminato.",
    inputSchema: eliminaPreventivoInput,
    execute: async (input) => {
      const { id } = eliminaPreventivoInput.parse(input);
      const p = await deleteDraftQuote(actor, id);
      return { eliminato: { id, numero: p.number, titolo: p.title, stato: p.status } };
    },
  });

/* ── compila_preventivo: il documento dell'editor, scritto dall'agente. ── */

/** Testo del modello (markdown) → HTML del documento; "" resta "" (= svuota). */
function html(markdown: string): string {
  // markdownToHtml su un testo vuoto dà "<p></p>": non è "vuoto" per nessuno.
  return markdown.trim() ? markdownToHtml(markdown) : "";
}

const MARKDOWN = "in markdown (elenchi con '- ', **grassetto**, titoletti con '### ')";

const faseInput = z.object({
  id: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Id di una fase esistente (da leggi_preventivo) da ritoccare; ometterlo AGGIUNGE una fase in fondo",
    ),
  title: z
    .string()
    .min(1)
    .max(5000)
    .optional()
    .describe("Titolo della fase (obbligatorio per una fase nuova)"),
  subtitle: z.string().max(5000).optional(),
  description: z.string().max(50_000).optional().describe(`Descrizione della fase ${MARKDOWN}`),
  deliverable: z.string().max(5000).optional().describe("Cosa si consegna a fine fase"),
  effortDays: z.coerce
    .number()
    .min(0)
    .max(9999.99)
    .optional()
    .describe("Impegno stimato in giornate"),
  amount: z.coerce.number().min(0).optional().describe("Importo della fase in EUR"),
});

const sezioneInput = z.object({
  key: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Sezione da scrivere: una standard (perimetro_escluso, fase_successiva, garanzia, " +
        "proprieta_software, costi_terze_parti, note_finali) o una personalizzata già esistente " +
        "(custom-…, da leggi_preventivo). Ometterla, con un title, crea una sezione personalizzata nuova",
    ),
  title: z.string().max(200).optional().describe("Titolo: solo per le sezioni personalizzate"),
  content: z
    .string()
    .max(50_000)
    .optional()
    .describe(`Testo della sezione ${MARKDOWN}; "" la svuota`),
  enabled: z
    .boolean()
    .optional()
    .describe(
      "Se compare nel documento. Omettilo: una sezione a cui dai un testo si accende da sola. " +
        "`false` la SPEGNE anche se ha testo (resta invisibile): passalo solo se l'utente vuole " +
        "nasconderla, e non copiarlo dal campo `attiva` di leggi_preventivo",
    ),
});

const clausolaInput = z.object({
  id: z
    .string()
    .min(1)
    .optional()
    .describe("Id di una clausola esistente; ometterlo ne aggiunge una"),
  title: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe("Titolo (obbligatorio per una clausola nuova)"),
  body: z
    .string()
    .max(50_000)
    .optional()
    .describe(`Testo ${MARKDOWN} (obbligatorio per una clausola nuova)`),
});

const compilaPreventivoInput = z.object({
  id: z.string().min(1).describe("Id del preventivo (quello aperto nell'editor, o da `cerca`)"),
  clientId: z.string().min(1).optional().describe("Nuovo cliente (id da `cerca`)"),
  projectId: z
    .string()
    .optional()
    .describe("Progetto collegato (id da lista_progetti, deve essere del cliente); \"\" lo scollega"),
  issueDate: z.string().regex(GIORNO_ISO).optional().describe("Data di emissione YYYY-MM-DD"),
  validUntil: z.string().regex(GIORNO_ISO).optional().describe("Valido fino a YYYY-MM-DD"),
  taxRate: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Aliquota IVA del documento in % (con emittente forfettario l'IVA resta 0)"),
  discountAmount: z.coerce
    .number()
    .min(0)
    .optional()
    .describe("Sconto a livello documento in EUR"),
  notes: z
    .string()
    .max(5000)
    .optional()
    .describe(`Note del preventivo ${MARKDOWN}; "" le svuota. NON compaiono nel documento/PDF`),
  terms: z
    .string()
    .max(5000)
    .optional()
    .describe(`Termini del preventivo ${MARKDOWN}; "" li svuota. NON compaiono nel documento/PDF`),
  title: z.string().max(5000).optional().describe("Titolo del documento"),
  subtitle: z.string().max(5000).optional(),
  subject: z.string().max(5000).optional().describe("Oggetto"),
  intro: z.string().max(50_000).optional().describe(`Introduzione ${MARKDOWN}; "" la toglie`),
  phases: z
    .array(faseInput)
    .max(50)
    .optional()
    .describe(
      "Fasi da ritoccare (con id: cambiano SOLO i campi che passi) o da aggiungere (senza id). " +
        "Le fasi non nominate restano come sono",
    ),
  removePhaseIds: z.array(z.string().min(1)).optional().describe("Id delle fasi da eliminare"),
  timeline: z
    .array(
      z.object({
        label: z.string().min(1).max(200),
        period: z.string().min(1).max(100).describe("Es. 'Settimane 1-2'"),
      }),
    )
    .max(50)
    .optional()
    .describe("Tempistiche: la lista COMPLETA, sostituisce quella attuale"),
  sections: z
    .array(sezioneInput)
    .optional()
    .describe("Sezioni da scrivere; quelle non nominate restano come sono"),
  clauses: z
    .array(clausolaInput)
    .optional()
    .describe("Clausole da ritoccare (con id) o da aggiungere (senza id)"),
  removeClauseIds: z
    .array(z.string().min(1))
    .optional()
    .describe("Id delle clausole da eliminare"),
});

type FaseInput = z.infer<typeof faseInput>;
type SezioneInput = z.infer<typeof sezioneInput>;
type ClausolaInput = z.infer<typeof clausolaInput>;

/** Gli id nominati devono esistere: un id inventato è un errore, non una riga nuova. */
function assertIdsNoti(noti: Set<string>, ids: string[], cosa: string): void {
  for (const id of ids) {
    if (!noti.has(id)) {
      throw new ValidationError(
        `${cosa} ${id} non trovata: rileggi il preventivo con leggi_preventivo`,
      );
    }
  }
}

/**
 * Fasi finali: quelle esistenti con le sole modifiche richieste, poi le nuove.
 * Si lavora PER ID e non sulla lista completa: un modello che dovesse
 * rimandare tutte le fasi per ritoccarne una cancellerebbe il resto al primo
 * elenco incompleto.
 */
function unisciFasi(q: QuoteWithLines, fasi: FaseInput[], rimuovi: string[]) {
  const esistenti = linesAsComputableInput(
    [...q.lines].sort((a, b) => a.position - b.position),
  );
  assertIdsNoti(
    new Set(esistenti.map((l) => l.id!)),
    [...rimuovi, ...fasi.flatMap((f) => (f.id ? [f.id] : []))],
    "Fase",
  );
  const patch = new Map(fasi.flatMap((f) => (f.id ? [[f.id, f] as const] : [])));
  const tenute = esistenti
    .filter((l) => !rimuovi.includes(l.id!))
    .map((l) => {
      const f = patch.get(l.id!);
      if (!f) return l;
      return {
        ...l,
        ...(f.title !== undefined ? { title: f.title } : {}),
        ...(f.subtitle !== undefined ? { subtitle: f.subtitle } : {}),
        ...(f.deliverable !== undefined ? { deliverable: f.deliverable } : {}),
        ...(f.effortDays !== undefined ? { effortDays: f.effortDays } : {}),
        // La descrizione ricca sostituisce anche il testo semplice: lo deriva il service.
        ...(f.description !== undefined
          ? { descriptionHtml: html(f.description) || undefined, description: undefined }
          : {}),
        // Nel documento la quantità è sempre 1: l'importo è il prezzo della fase.
        ...(f.amount !== undefined ? { quantity: 1, unitPrice: f.amount } : {}),
      };
    });
  const nuove = fasi
    .filter((f) => !f.id)
    .map((f) => {
      if (!f.title) throw new ValidationError("Una fase nuova vuole un titolo");
      return {
        title: f.title,
        subtitle: f.subtitle,
        deliverable: f.deliverable,
        effortDays: f.effortDays,
        descriptionHtml: f.description ? html(f.description) || undefined : undefined,
        quantity: 1,
        unitPrice: f.amount ?? 0,
        taxRate: 0,
        discountAmount: 0,
      };
    });
  return [...tenute, ...nuove];
}

const SEZIONI_STANDARD = new Set<string>(sectionKeySchema.options);

/** Sezioni finali: le esistenti, con le modifiche richieste unite per chiave. */
function unisciSezioni(esistenti: QuoteSectionConfig[], sezioni: SezioneInput[]) {
  const elenco: QuoteSectionConfig[] = [...esistenti]
    .sort((a, b) => a.position - b.position)
    .map((s) => ({ ...s }));
  for (const s of sezioni) {
    let sezione = s.key ? elenco.find((e) => e.key === s.key) : undefined;
    if (!sezione) {
      if (s.key && !SEZIONI_STANDARD.has(s.key)) {
        throw new ValidationError(
          `Sezione ${s.key} non trovata: rileggi il preventivo con leggi_preventivo`,
        );
      }
      if (!s.key && !s.title?.trim()) {
        throw new ValidationError("Una sezione personalizzata nuova vuole un titolo");
      }
      // Sezione standard mai configurata, o personalizzata nuova.
      sezione = {
        key: s.key ?? `custom-${crypto.randomUUID()}`,
        enabled: false,
        position: elenco.length,
      };
      elenco.push(sezione);
    }
    if (s.title !== undefined) sezione.title = s.title;
    if (s.content !== undefined) sezione.contentHtml = html(s.content) || undefined;
    // Un testo non vuoto accende la sezione, salvo `enabled` esplicito: una
    // sezione con contenuto e spenta e' invisibile nel documento.
    sezione.enabled = s.enabled ?? (s.content?.trim() ? true : sezione.enabled);
  }
  return elenco.map((s, position) => ({ ...s, position }));
}

/** Clausole finali: stesse regole delle fasi (per id, nuove in fondo). */
function unisciClausole(q: QuoteWithLines, clausole: ClausolaInput[], rimuovi: string[]) {
  const esistenti = [...q.clauses].sort((a, b) => a.position - b.position);
  assertIdsNoti(
    new Set(esistenti.map((c) => c.id)),
    [...rimuovi, ...clausole.flatMap((c) => (c.id ? [c.id] : []))],
    "Clausola",
  );
  const patch = new Map(clausole.flatMap((c) => (c.id ? [[c.id, c] as const] : [])));
  const tenute = esistenti
    .filter((c) => !rimuovi.includes(c.id))
    .map((c) => {
      const p = patch.get(c.id);
      return {
        id: c.id,
        sourceTemplateId: c.sourceTemplateId ?? undefined,
        title: p?.title ?? c.title,
        bodyHtml: p?.body !== undefined ? html(p.body) : c.bodyHtml,
      };
    });
  const nuove = clausole
    .filter((c) => !c.id)
    .map((c) => {
      if (!c.title || !c.body?.trim()) {
        throw new ValidationError("Una clausola nuova vuole titolo e testo");
      }
      return { title: c.title, bodyHtml: html(c.body) };
    });
  return [...tenute, ...nuove].map((c, position) => ({ ...c, position }));
}

const compilaPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "compila_preventivo",
    kind: "write",
    description:
      "Scrive nel documento di un preventivo dell'editor (tutti quelli nuovi): titolo, " +
      "introduzione, fasi, tempistiche, sezioni e clausole, più la testata (cliente, progetto, " +
      "data di emissione, validità, aliquota IVA, sconto) e note/termini. È il tool da usare quando l'utente " +
      "ha il preventivo aperto nell'editor e ti chiede di compilarlo o ritoccarlo: l'editor si " +
      "aggiorna da solo. Leggi PRIMA il preventivo con leggi_preventivo (servono gli id di fasi " +
      "e clausole). Passa solo ciò che cambi: fasi e clausole si ritoccano per id, le nuove si " +
      "accodano, si eliminano solo con removePhaseIds/removeClauseIds. I testi lunghi si " +
      "scrivono in markdown. I totali li ricalcola il sistema: non passarli. Se torna un " +
      "conflitto, l'utente ha salvato nel frattempo: rileggi e riprova una volta. " +
      "ATTENZIONE a note e termini: nei preventivi dell'editor NON compaiono nel documento né " +
      "nel PDF (per testo che il cliente deve vedere usa sezioni o clausole); sono campi " +
      "collaborativi, quindi se qualcuno li ha aperti dal vivo nell'app il suo prossimo " +
      "salvataggio prevale sul tuo; sui preventivi accettati li cambia solo un amministratore. " +
      "Una sezione a cui dai un testo si accende da sola (salvo enabled esplicito). La " +
      "scrittura finisce in audit.",
    inputSchema: compilaPreventivoInput,
    execute: async (input) => {
      const { id, ...campi } = compilaPreventivoInput.parse(input);
      const q = await getQuote(actor, id);
      if (q.templateId === QUOTE_TEMPLATE_LEGACY) {
        throw new ValidationError(
          "Preventivo legacy (form classico): si modifica con aggiorna_preventivo",
        );
      }
      const documento = {
        // Concorrenza ottimistica: se l'utente salva fra la lettura e questa
        // scrittura, il service risponde CONFLICT invece di sovrascriverlo.
        expectedUpdatedAt: q.updatedAt.toISOString(),
        ...(campi.clientId !== undefined ? { clientId: campi.clientId } : {}),
        ...(campi.projectId !== undefined ? { projectId: campi.projectId } : {}),
        ...(campi.issueDate !== undefined ? { issueDate: campi.issueDate } : {}),
        ...(campi.validUntil !== undefined ? { validUntil: campi.validUntil } : {}),
        ...(campi.taxRate !== undefined ? { taxRate: campi.taxRate } : {}),
        ...(campi.discountAmount !== undefined ? { discountAmount: campi.discountAmount } : {}),
        ...(campi.title !== undefined ? { title: campi.title } : {}),
        ...(campi.subtitle !== undefined ? { subtitle: campi.subtitle } : {}),
        ...(campi.subject !== undefined ? { subject: campi.subject } : {}),
        ...(campi.intro !== undefined ? { introHtml: html(campi.intro) } : {}),
        ...(campi.phases || campi.removePhaseIds
          ? { lines: unisciFasi(q, campi.phases ?? [], campi.removePhaseIds ?? []) }
          : {}),
        ...(campi.timeline ? { timelineItems: campi.timeline } : {}),
        ...(campi.sections
          ? { sectionsConfig: unisciSezioni(q.sectionsConfig, campi.sections) }
          : {}),
        ...(campi.clauses || campi.removeClauseIds
          ? { clauses: unisciClausole(q, campi.clauses ?? [], campi.removeClauseIds ?? []) }
          : {}),
      };
      const haTesti = campi.notes !== undefined || campi.terms !== undefined;
      // Se arrivano solo note/termini non c'è nessun documento da riscrivere.
      const soloTesti = haTesti && Object.keys(documento).length === 1;
      // Prima il documento (ha il token di concorrenza), poi i testi, che
      // spostano l'updatedAt senza controllarlo.
      let aggiornato = soloTesti
        ? q
        : await updateQuoteDocument(actor, id, documento, { audit: true });
      if (haTesti) {
        aggiornato = await updateQuoteTexts(actor, id, {
          // Colonne rich-text (HTML): il markdown del modello diventa HTML vero,
          // "" resta "" (= svuota).
          ...(campi.notes !== undefined ? { notes: html(campi.notes) } : {}),
          ...(campi.terms !== undefined ? { terms: html(campi.terms) } : {}),
        });
      }
      return {
        compilato: {
          id,
          numero: aggiornato.number,
          titolo: aggiornato.title,
          fasi: aggiornato.lines.length,
          aliquotaIva: aggiornato.taxRate,
          totale: aggiornato.totalAmount,
          valuta: aggiornato.currency,
          // Esito delle sezioni scritte: una con testo ma spenta si vede subito.
          ...(campi.sections
            ? {
                sezioni: aggiornato.sectionsConfig.map((s) => ({
                  chiave: s.key,
                  titolo: s.title ?? QUOTE_DOC_SECTION_LABELS[s.key] ?? s.key,
                  attiva: s.enabled,
                })),
              }
            : {}),
        },
      };
    },
  });

/**
 * Tool del gruppo preventivi disponibili per questo utente.
 *
 * `canWrite` è il gate di scrittura dell'agente deciso dal chiamante (chiave
 * `agent` per la chat in-app, `mcp` per il connettore); i permessi del modulo
 * `quotes` decidono il resto: lettura con `read`, creazione/modifica/stato/PDF
 * e cancellazione con `manage`, esattamente come nella UI.
 */
export function buildPreventiviTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  if (!canReadQuotes(actor)) return [];
  const tools: AgentToolDef[] = [listaPreventiviTool(actor), leggiPreventivoTool(actor)];
  // Il confronto accettati-senza-fattura tocca anche le fatture: si offre solo
  // a chi può leggere entrambi i moduli (il service di entrambi rifà i gate).
  if (canReadInvoices(actor)) tools.push(preventiviSenzaFatturaTool(actor));
  if (!canWrite || !canManageQuotes(actor)) return tools;
  tools.push(
    creaPreventivoTool(actor),
    aggiornaPreventivoTool(actor),
    compilaPreventivoTool(actor),
    cambiaStatoPreventivoTool(actor),
    cambiaAttribuzionePreventivoTool(actor),
    generaPdfPreventivoTool(actor),
    eliminaPreventivoTool(actor),
  );
  return tools;
}
