import { z } from "zod";
import { InvoiceStatus } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, giorno, nomiPerTask, tool } from "./agent.toolkit";
import { canManageInvoices, canReadInvoices } from "@/modules/invoices/invoice.permissions";
import {
  changeInvoiceStatus,
  createInvoice,
  createInvoiceFromQuote,
  getInvoice,
  listInvoices,
  updateInvoice,
} from "@/modules/invoices/invoice.service";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import { getQuote } from "@/modules/quotes/quote.service";

/**
 * Gruppo FATTURE del registro dei tool dell'agente in-app. Le regole di
 * progetto sono quelle documentate in testa a agent.tools.ts: adattatori
 * sottili sopra i service, proiezioni compatte con chiavi italiane,
 * descrizioni curate (sono il meccanismo con cui il modello sceglie il tool).
 *
 * Le fatture erano rimaste fuori dal registro per prudenza: sono il documento
 * su cui poggia l'audit fiscale. Ora ci sono per intero, ma nessuna
 * protezione si è spostata qui: `requirePermission` in ogni funzione del
 * service, la mappa INVOICE_TRANSITIONS, l'audit log su creazione/modifica/
 * stato/eliminazione, il soft delete e il ripristino del preventivo collegato
 * restano tutti in invoice.service.ts. Questi tool fanno due sole cose:
 * offrirsi solo a chi i permessi lascerebbero comunque passare (sotto) e
 * proiettare il risultato.
 *
 * Niente tool per il PDF: HUB non genera il PDF/XML delle fatture (solo quello
 * dei preventivi), quindi non c'è nulla da esporre.
 */

/* ── Letture ───────────────────────────────────────────────────────────── */

const listaFattureInput = z.object({
  clientId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo le fatture di questo cliente (id da `cerca` o scheda_cliente)"),
  quoteId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo le fatture nate da questo preventivo (id da lista_preventivi)"),
  status: z
    .nativeEnum(InvoiceStatus)
    .optional()
    .describe("draft (bozza), issued (emessa), partially_paid, paid, overdue (scaduta), cancelled"),
  search: z
    .string()
    .optional()
    .describe("Ricerca libera sul numero della fattura e sul nome del cliente"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaFattureTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_fatture",
    kind: "read",
    description:
      "Elenca le fatture dalla più recente: numero, cliente, stato, totale, quanto è già " +
      "stato incassato e la data di scadenza. Filtri per cliente, preventivo, stato e " +
      "ricerca libera. È il punto di partenza per le domande su fatturato, insoluti e " +
      "scadenze; da qui prendi l'`id` da passare a leggi_fattura, aggiorna_fattura o " +
      "cambia_stato_fattura. Righe, imponibile, IVA e data di emissione non stanno qui: per " +
      "quelli usa leggi_fattura.",
    inputSchema: listaFattureInput,
    execute: async (input) => {
      const q = listaFattureInput.parse(input);
      const result = await listInvoices(actor, {
        clientId: q.clientId,
        quoteId: q.quoteId,
        status: q.status,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      const nomi = await nomiPerTask(actor);
      return {
        totale: result.total,
        fatture: result.items.map((f) => ({
          id: f.id,
          numero: f.number,
          cliente: nomi.cliente.get(f.clientId) ?? null,
          stato: f.status,
          totale: f.totalAmount,
          pagato: f.paidAmount,
          valuta: f.currency,
          scadenza: giorno(f.dueDate),
        })),
      };
    },
  });

const leggiFatturaInput = z.object({
  invoiceId: z.string().min(1).describe("Id della fattura (da `cerca` o lista_fatture)"),
});

const leggiFatturaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_fattura",
    kind: "read",
    description:
      "Il dettaglio completo di una fattura: testata (numero, stato, cliente, progetto, " +
      "date, regime fiscale di chi l'ha emessa), le righe una per una e i totali reali — " +
      "imponibile, sconto, contributo previdenziale, IVA, marca da bollo, totale e quanto " +
      "è già incassato. Usalo quando la riga di lista_fatture non basta, e sempre prima di " +
      "aggiorna_fattura se devi rimandare le righe. Se la fattura nasce da un preventivo, " +
      "qui trovi il numero e l'id di quel preventivo.",
    inputSchema: leggiFatturaInput,
    execute: async (input) => {
      const { invoiceId } = leggiFatturaInput.parse(input);
      const f = await getInvoice(actor, invoiceId);
      const nomi = await nomiPerTask(actor);

      // Solo i campi fiscali davvero in gioco: su una fattura senza sconto,
      // senza contributo e senza bollo quelle tre voci a zero sarebbero tre
      // righe di rumore nel contesto del modello.
      const totali: Record<string, unknown> = {
        imponibile: f.subtotalAmount,
        iva: { aliquota: f.taxRate, importo: f.taxAmount },
        totale: f.totalAmount,
        pagato: f.paidAmount,
        valuta: f.currency,
      };
      if (f.discountAmount > 0) totali.sconto = f.discountAmount;
      if (f.contributoPrevidenzialeAmount > 0) {
        totali.contributoPrevidenziale = {
          aliquota: f.contributoPrevidenzialeRate,
          importo: f.contributoPrevidenzialeAmount,
        };
      }
      if (f.marcaDaBolloApplied) totali.marcaDaBollo = f.marcaDaBolloAmount;

      return {
        id: f.id,
        numero: f.number,
        stato: f.status,
        cliente: nomi.cliente.get(f.clientId) ?? null,
        clienteId: f.clientId,
        progetto: f.projectId ? (nomi.progetto.get(f.projectId) ?? null) : null,
        emissione: giorno(f.issueDate),
        scadenza: giorno(f.dueDate),
        // Spiega perché l'IVA può essere 0: un emittente forfettario (persona
        // o azienda) non ne applica mai.
        regimeEmittente: f.issuerTaxRegime,
        righe: f.lines.map((r) => ({
          titolo: r.title,
          descrizione: r.description,
          quantita: r.quantity,
          prezzoUnitario: r.unitPrice,
          iva: r.taxRate,
          sconto: r.discountAmount,
          totaleRiga: r.lineTotal,
        })),
        totali,
        preventivo: f.quoteId
          ? {
              id: f.quoteId,
              // Il numero è ciò di cui si parla ("PRV-2026-001"), non il cuid.
              // Se il preventivo non è leggibile (permessi, archiviato) resta
              // l'id: una fattura si deve poter leggere comunque.
              numero: canReadQuotes(actor)
                ? await getQuote(actor, f.quoteId)
                    .then((p) => p.number)
                    .catch(() => null)
                : null,
            }
          : null,
        note: f.notes,
      };
    },
  });

/* ── Scritture ─────────────────────────────────────────────────────────── */

const rigaFatturaInput = z.object({
  title: z.string().min(1).max(300).describe("Voce fatturata (es. \"Sviluppo sito vetrina\")"),
  description: z.string().optional().describe("Dettaglio della voce, se serve"),
  quantity: z.coerce.number().positive().describe("Quantità, maggiore di zero (ore, giornate, pezzi…)"),
  unitPrice: z.coerce.number().min(0).describe("Prezzo unitario in EUR, IVA esclusa (zero ammesso)"),
  taxRate: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "Aliquota IVA della riga in % (default 0): è un dato della riga, l'IVA del " +
        "documento resta quella di testata",
    ),
});

const GIORNO_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const creaFatturaInput = z.object({
  clientId: z.string().min(1).describe("Cliente da fatturare (id da `cerca`)"),
  lines: z.array(rigaFatturaInput).min(1).describe("Le righe della fattura: almeno una"),
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe("Progetto collegato, se la fattura riguarda un progetto (id da lista_progetti)"),
  issueDate: z
    .string()
    .regex(GIORNO_REGEX)
    .optional()
    .describe("Data di emissione YYYY-MM-DD (default: oggi)"),
  dueDate: z
    .string()
    .regex(GIORNO_REGEX)
    .optional()
    .describe("Scadenza del pagamento YYYY-MM-DD (default: emissione + i giorni configurati)"),
  discountAmount: z.coerce
    .number()
    .min(0)
    .optional()
    .describe("Sconto di testata in EUR, sottratto all'imponibile"),
  taxRate: z.coerce
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "Aliquota IVA del documento in % (default: quella delle impostazioni). Un emittente " +
        "in regime forfettario non applica mai IVA, qualunque valore arrivi qui",
    ),
  marcaDaBolloApplied: z
    .boolean()
    .optional()
    .describe(
      "Applica la marca da bollo, con l'importo dalle impostazioni: serve sulle fatture " +
        "senza IVA sopra i 77,47 €",
    ),
  notes: z.string().optional().describe("Note da riportare in fattura"),
});

const creaFatturaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_fattura",
    kind: "write",
    description:
      "Crea una fattura per un cliente con le sue righe. Il numero è assegnato " +
      "automaticamente: dalla numerazione dell'azienda se fattura come azienda, dalla " +
      "numerazione di chi emette se fattura come professionista (es. FT-2026-003); la fattura nasce " +
      "in bozza (draft): per emetterla serve poi cambia_stato_fattura. IVA, contributo " +
      "previdenziale e marca da bollo li calcola HUB dal regime fiscale dell'emittente (la persona o l'azienda, " +
      "secondo come fattura) e dalle impostazioni: non calcolarli tu, passa solo gli importi netti delle righe. " +
      "Se per quel lavoro esiste già un preventivo accettato usa invece " +
      "crea_fattura_da_preventivo, che ne ricopia righe e importi. Usalo SOLO quando " +
      "l'utente chiede esplicitamente di creare una fattura.",
    inputSchema: creaFatturaInput,
    execute: async (input) => {
      const q = creaFatturaInput.parse(input);
      // `issuedByUserId` resta fuori dall'input: è l'utente corrente (l'emittente
      // in modalità professionista, il responsabile in modalità azienda) e il
      // service lo risolve da sé, numerazione compresa.
      const f = await createInvoice(actor, q);
      return {
        creata: {
          id: f.id,
          numero: f.number,
          stato: f.status,
          totale: f.totalAmount,
          valuta: f.currency,
          emissione: giorno(f.issueDate),
          scadenza: giorno(f.dueDate),
        },
      };
    },
  });

const creaFatturaDaPreventivoInput = z.object({
  quoteId: z
    .string()
    .min(1)
    .describe("Id del preventivo accettato da fatturare (id da `cerca` o lista_preventivi)"),
});

const creaFatturaDaPreventivoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_fattura_da_preventivo",
    kind: "write",
    description:
      "Trasforma un preventivo ACCETTATO in fattura: la fattura nasce con le righe, gli " +
      "importi e i dati fiscali del preventivo, e il preventivo passa a \"fatturato\" " +
      "(invoiced) — le due cose in un'unica transazione, o entrambe o nessuna. È il flusso " +
      "da preferire quando per quel lavoro un preventivo accettato esiste già: evita di " +
      "riscrivere le righe a mano con crea_fattura e tiene allineati i due documenti. Un " +
      "preventivo in qualsiasi altro stato viene rifiutato: fallo prima accettare. Usalo " +
      "SOLO quando l'utente chiede esplicitamente di fatturare un preventivo.",
    inputSchema: creaFatturaDaPreventivoInput,
    execute: async (input) => {
      const { quoteId } = creaFatturaDaPreventivoInput.parse(input);
      const f = await createInvoiceFromQuote(actor, quoteId);
      return {
        creata: {
          id: f.id,
          numero: f.number,
          stato: f.status,
          totale: f.totalAmount,
          valuta: f.currency,
          emissione: giorno(f.issueDate),
          scadenza: giorno(f.dueDate),
          daPreventivo: quoteId,
        },
      };
    },
  });

const aggiornaFatturaInput = z.object({
  invoiceId: z.string().min(1).describe("Id della fattura (da `cerca` o lista_fatture)"),
  lines: z
    .array(rigaFatturaInput)
    .min(1)
    .optional()
    .describe(
      "Sostituisce TUTTE le righe: rileggile con leggi_fattura e rimandale complete, non " +
        "solo quella che cambia",
    ),
  issueDate: z.string().regex(GIORNO_REGEX).optional().describe("Nuova data di emissione YYYY-MM-DD"),
  dueDate: z.string().regex(GIORNO_REGEX).optional().describe("Nuova scadenza YYYY-MM-DD"),
  discountAmount: z.coerce.number().min(0).optional().describe("Nuovo sconto di testata in EUR"),
  taxRate: z.coerce.number().min(0).max(100).optional().describe("Nuova aliquota IVA del documento in %"),
  marcaDaBolloApplied: z.boolean().optional().describe("Applica o togli la marca da bollo"),
  notes: z.string().optional().describe("Nuove note della fattura"),
});

const aggiornaFatturaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_fattura",
    kind: "write",
    description:
      "Modifica una fattura esistente: righe, date, sconto di testata, aliquota IVA, marca " +
      "da bollo, note. Passa solo ciò che cambia, il resto resta com'è, e i totali vengono " +
      "ricalcolati da HUB. Due limiti da sapere prima: le righe si riscrivono in blocco " +
      "(se passi `lines` sostituisci tutte quelle esistenti, quindi leggile prima con " +
      "leggi_fattura), e cliente e progetto di una fattura non si cambiano da qui. Lo stato " +
      "ha un flusso suo: usa cambia_stato_fattura. Ogni modifica finisce nell'audit log. " +
      "Usalo SOLO quando l'utente chiede esplicitamente di modificare la fattura.",
    inputSchema: aggiornaFatturaInput,
    execute: async (input) => {
      const { invoiceId, ...campi } = aggiornaFatturaInput.parse(input);
      // updateInvoice riscrive il documento intero e RICALCOLA i totali da ciò
      // che riceve: i campi fiscali non passati tornerebbero ai default (lo
      // sconto a 0, l'IVA a quella delle impostazioni, il bollo via). Il merge
      // con la fattura attuale si fa quindi qui, così il modello manda solo la
      // differenza. Cliente, progetto ed emittente non sono nel payload di
      // scrittura del service: `clientId` serve solo a superarne la validazione.
      const esistente = await getInvoice(actor, invoiceId);
      const f = await updateInvoice(actor, invoiceId, {
        clientId: esistente.clientId,
        issueDate: campi.issueDate,
        dueDate: campi.dueDate,
        notes: campi.notes,
        discountAmount: campi.discountAmount ?? esistente.discountAmount,
        taxRate: campi.taxRate ?? esistente.taxRate,
        contributoPrevidenzialeRate: esistente.contributoPrevidenzialeRate,
        marcaDaBolloApplied: campi.marcaDaBolloApplied ?? esistente.marcaDaBolloApplied,
        // `|| undefined`: a bollo non applicato l'importo salvato è 0, e uno
        // zero esplicito vincerebbe sul default delle impostazioni — chi
        // accende la marca da bollo adesso la otterrebbe da 0 €.
        marcaDaBolloAmount: esistente.marcaDaBolloAmount || undefined,
        lines:
          campi.lines ??
          esistente.lines.map((r) => ({
            title: r.title,
            description: r.description ?? undefined,
            quantity: r.quantity,
            unitPrice: r.unitPrice,
            taxRate: r.taxRate,
            discountAmount: r.discountAmount,
          })),
      });
      return {
        aggiornata: {
          id: f.id,
          numero: f.number,
          stato: f.status,
          totale: f.totalAmount,
          valuta: f.currency,
        },
      };
    },
  });

const cambiaStatoFatturaInput = z.object({
  invoiceId: z.string().min(1).describe("Id della fattura (da `cerca` o lista_fatture)"),
  status: z
    .nativeEnum(InvoiceStatus)
    .describe("Nuovo stato: draft, issued, partially_paid, paid, overdue, cancelled"),
});

const cambiaStatoFatturaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "cambia_stato_fattura",
    kind: "write",
    description:
      "Cambia lo stato di una fattura passando dal flusso dedicato (controllo delle " +
      "transizioni ammesse + audit log). Transizioni: bozza (draft) → emessa o annullata; " +
      "emessa (issued) → pagata, annullata, o di nuovo bozza; parzialmente pagata → emessa, " +
      "pagata o annullata; scaduta (overdue) → emessa, pagata o annullata; pagata (paid) → " +
      "emessa, per correggere un errore; annullata (cancelled) → bozza. Ogni altro salto " +
      "viene rifiutato. Gli stati d'incasso si aggiornano già da soli quando registri gli " +
      "incassi con crea_incasso: qui si forzano solo per correggere. Annullare una fattura " +
      "nata da un preventivo riporta quel preventivo ad \"accettato\", così può essere " +
      "rifatturato: ci pensa HUB, non fare altro. Usalo SOLO quando l'utente chiede " +
      "esplicitamente di cambiare lo stato della fattura.",
    inputSchema: cambiaStatoFatturaInput,
    execute: async (input) => {
      const q = cambiaStatoFatturaInput.parse(input);
      const f = await changeInvoiceStatus(actor, q.invoiceId, { status: q.status });
      return { aggiornata: { id: f.id, numero: f.number, stato: f.status } };
    },
  });

/**
 * Tool del gruppo fatture per questo utente. Doppio cancello, come per gli
 * altri gruppi economici: `canWrite` è il livello dell'utente sul modulo
 * `agent` (o `mcp` per il connettore), i permessi del modulo `invoices`
 * decidono cosa viene OFFERTO. Chi non ha nemmeno la lettura non vede il
 * gruppo: gli mostreremmo solo PermissionDeniedError. I service rifanno
 * comunque i loro controlli — questo è il filtro dell'offerta, non
 * l'autorizzazione.
 */
export function buildFattureTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  if (!canReadInvoices(actor)) return [];

  const tools: AgentToolDef[] = [listaFattureTool(actor), leggiFatturaTool(actor)];
  if (!canWrite || !canManageInvoices(actor)) return tools;

  tools.push(
    creaFatturaTool(actor),
    creaFatturaDaPreventivoTool(actor),
    aggiornaFatturaTool(actor),
    cambiaStatoFatturaTool(actor),
  );
  return tools;
}
