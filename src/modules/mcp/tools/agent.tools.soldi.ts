import { z } from "zod";
import { DEFAULT_CURRENCY, roundMoney, sumMoney } from "@/lib/money";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, giorno, tool } from "./agent.toolkit";
import { canManageMoney } from "@/modules/money/money.permissions";
import { canUsePersonalFinance } from "@/modules/personal-finance/personal-finance.permissions";
import { getPersonalFinanceOverview } from "@/modules/personal-finance/personal-finance.service";
import type { SelectedAccount } from "@/modules/personal-finance/personal-finance.types";
import {
  getAccountStatement,
  getMovementsTotals,
  listAccounts,
  listMovements,
} from "@/modules/money/money.service";
import type {
  MoneyAccountWithBalance,
  MoneyMovementListItem,
} from "@/modules/money/money.types";

/**
 * Gruppo soldi del registro dell'agente: conti, movimenti ed estratto conto.
 *
 * **Tutto e solo in lettura, per scelta.** Il modulo soldi è l'unico posto
 * dell'app dove il dato non si "corregge": il saldo di un conto è DERIVATO
 * (`initialBalance` + entrate − uscite, vedi money.balance.ts) e le rettifiche
 * si fanno aggiungendo un movimento, mai modificando lo storico (CLAUDE.md,
 * regole di dominio del modulo soldi). Un movimento sbagliato inserito da un
 * agente non è un errore di battitura: è una riga in più nell'audit e un saldo
 * che non torna, e va poi rettificata a mano. Quindi qui non esiste `canWrite`
 * e nessun tool di classe `write`: creare conti e movimenti resta
 * un gesto umano, dalla UI. I movimenti automatici continuano a nascere da
 * incassi e spese (`crea_incasso`, `crea_spesa` in agent.tools.ts), che hanno
 * già il loro flusso di stato e il loro audit.
 *
 * Il gate di OFFERTA è `canManageMoney`, non `canReadMoney`: ogni funzione di
 * money.service richiede "manage" anche per le sole letture (come la pagina
 * /dashboard/soldi). Offrire questi tool a chi ha solo "read" gli darebbe tre
 * tool che rispondono unicamente FORBIDDEN.
 */

/** Valuta dei conti quando è una sola (V1 è monovaluta); null se divergono. */
function valutaUnica(conti: MoneyAccountWithBalance[]): string | null {
  const valute = new Set(conti.map((c) => c.currency));
  return valute.size === 1 ? [...valute][0] : null;
}

/**
 * Anagrafica compatta di un conto, condivisa da saldo_conti ed estratto_conto.
 * Solo conti aziendali: i personali vivono solo nella finanza personale di
 * ciascun utente e non arrivano più qui (money.service li filtra a monte);
 * all'agente arrivano da `finanza_personale`, sempre e solo i propri.
 */
function rigaConto(c: MoneyAccountWithBalance) {
  return {
    id: c.id,
    nome: c.name,
    tipo: c.type,
    saldo: c.balance,
    valuta: c.currency,
    attivo: c.isActive,
  };
}

/**
 * Riga di movimento comune a lista_movimenti ed estratto_conto: i conti
 * arrivano coi loro nomi, non con gli id, e l'origine dice se il movimento è
 * stato scritto a mano o generato da un incasso/una spesa.
 */
function rigaMovimento(
  m: MoneyMovementListItem,
  conti: Map<string, MoneyAccountWithBalance>,
) {
  const da = m.fromAccountId ? conti.get(m.fromAccountId) : undefined;
  const a = m.toAccountId ? conti.get(m.toAccountId) : undefined;
  return {
    id: m.id,
    data: giorno(m.movementDate),
    importo: m.amount,
    // La proiezione di listMovements non porta la valuta riga per riga: in V1
    // (monovaluta) è quella dei conti coinvolti.
    valuta: (a ?? da)?.currency ?? DEFAULT_CURRENCY,
    da: da?.name ?? null,
    a: a?.name ?? null,
    causale: m.reason,
    origine: m.paymentId ? "incasso" : m.expenseId ? "spesa" : "manuale",
  };
}

const saldoContiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "saldo_conti",
    kind: "read",
    description:
      "I conti soldi AZIENDALI con il loro saldo: banca, cassa, PayPal, conti tasse (i " +
      "conti personali dei singoli utenti non compaiono: vivono solo nella loro Finanza " +
      "personale). Usalo per 'quanti soldi abbiamo' e per prendere l'id di un conto da " +
      "passare a estratto_conto o a lista_movimenti. Il saldo è " +
      "DERIVATO dai movimenti (saldo iniziale + entrate − uscite): non esiste un campo " +
      "da impostare, e una correzione si fa solo con un movimento di rettifica dalla " +
      "UI — qui i soldi sono in sola lettura.",
    inputSchema: z.object({}),
    execute: async () => {
      const conti = await listAccounts(actor);
      return {
        totale: conti.length,
        // Somma già arrotondata: il modello non deve rifare l'aritmetica.
        saldoComplessivo: sumMoney(conti.map((c) => c.balance)),
        valuta: valutaUnica(conti) ?? DEFAULT_CURRENCY,
        conti: conti.map(rigaConto),
      };
    },
  });

const listaMovimentiInput = z.object({
  accountId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo i movimenti che toccano questo conto, in entrata o in uscita (id da `saldo_conti`)"),
  clientId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo i movimenti collegati a questo cliente (id da `cerca`)"),
  search: z.string().optional().describe("Testo cercato nella causale e nelle note del movimento"),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Dal giorno YYYY-MM-DD (incluso)"),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Al giorno YYYY-MM-DD (incluso)"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaMovimentiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_movimenti",
    kind: "read",
    description:
      "I movimenti di cassa (data, importo, conto di origine e destinazione, causale) con " +
      "i totali del filtro nella STESSA risposta: `totaliDelFiltro` dà entrate, uscite e " +
      "saldo netto su TUTTI i movimenti che soddisfano i filtri, non solo sulle righe " +
      "mostrate — non sommare tu le righe. Filtri: conto, cliente, testo e intervallo di " +
      "date (from/to inclusi). Per l'andamento mensile di un conto usa estratto_conto.",
    inputSchema: listaMovimentiInput,
    execute: async (input) => {
      const q = listaMovimentiInput.parse(input);
      const filtri = {
        accountId: q.accountId,
        clientId: q.clientId,
        search: q.search,
        from: q.from,
        to: q.to,
      };
      // I nomi dei conti costano una query sola (3 nel repository, senza N+1) e
      // servono sia alle righe sia a dire su quale conto sono i totali.
      const [conti, movimenti, totali, cliente] = await Promise.all([
        listAccounts(actor),
        listMovements(actor, { ...filtri, page: 1, pageSize: q.limit }),
        getMovementsTotals(actor, filtri),
        q.clientId ? nomeClienteSeAccessibile(actor, q.clientId) : Promise.resolve(null),
      ]);
      const perId = new Map(conti.map((c) => [c.id, c]));
      const contoFiltrato = q.accountId ? perId.get(q.accountId) : undefined;

      return {
        totale: movimenti.total,
        totaliDelFiltro: {
          entrate: totali.income,
          uscite: totali.expense,
          saldo: roundMoney(totali.income - totali.expense),
          valuta: contoFiltrato?.currency ?? valutaUnica(conti) ?? DEFAULT_CURRENCY,
        },
        filtro: {
          conto: contoFiltrato?.name ?? null,
          cliente: cliente,
          dal: q.from ?? null,
          al: q.to ?? null,
          testo: q.search ?? null,
        },
        // Il cliente collegato non è nella proiezione di listMovements: quando
        // serve, lo si dichiara una volta filtrando per `clientId`.
        movimenti: movimenti.items.map((m) => rigaMovimento(m, perId)),
      };
    },
  });

/** Nome del cliente filtrato, o null se non è accessibile. */
async function nomeClienteSeAccessibile(
  actor: AuthUser,
  clientId: string,
): Promise<string | null> {
  try {
    const { getClient } = await import("@/modules/clients/client.service");
    return (await getClient(actor, clientId)).name;
  } catch {
    return null;
  }
}

/** Righe di movimento riportate nell'estratto: è un riassunto, non un export. */
const ESTRATTO_MOVIMENTI_MAX = 10;

const estrattoContoInput = z.object({
  accountId: z.string().min(1).describe("Id del conto (da `saldo_conti`)"),
  search: z
    .string()
    .optional()
    .describe(
      "Restringe TUTTO l'estratto (totali, andamento mensile e movimenti) ai movimenti " +
        "che contengono questo testo in causale o note",
    ),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(ESTRATTO_MOVIMENTI_MAX)
    .default(ESTRATTO_MOVIMENTI_MAX)
    .describe(`Quanti movimenti recenti riportare (max ${ESTRATTO_MOVIMENTI_MAX})`),
});

const estrattoContoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "estratto_conto",
    kind: "read",
    description:
      "L'estratto di UN conto in una chiamata: saldo attuale, entrate/uscite, andamento " +
      "degli ultimi 12 mesi (mese per mese, col saldo progressivo) e i movimenti più " +
      "recenti. Usalo quando la domanda riguarda la storia o il trend di un conto; per " +
      "il solo saldo basta saldo_conti, per un elenco filtrato su più conti " +
      "lista_movimenti. `totali` copre tutto lo storico del conto (o il testo cercato), " +
      "non i soli 12 mesi del grafico.",
    inputSchema: estrattoContoInput,
    execute: async (input) => {
      const q = estrattoContoInput.parse(input);
      const [estratto, conti] = await Promise.all([
        getAccountStatement(actor, q.accountId, {
          search: q.search,
          page: 1,
          pageSize: q.limit,
        }),
        // Serve per dare un nome all'altro conto di un giroconto.
        listAccounts(actor),
      ]);
      const perId = new Map(conti.map((c) => [c.id, c]));

      return {
        conto: rigaConto(estratto.account),
        totali: {
          entrate: estratto.totals.income,
          uscite: estratto.totals.expense,
          saldo: roundMoney(estratto.totals.income - estratto.totals.expense),
          valuta: estratto.account.currency,
        },
        andamentoMensile: estratto.monthly.map((m) => ({
          // Il service manda il primo giorno del mese in ISO: al modello serve
          // il mese, non l'istante.
          mese: m.month.slice(0, 7),
          entrate: m.income,
          uscite: m.expense,
          saldoFineMese: m.balance,
        })),
        movimenti: {
          totale: estratto.movements.total,
          ultimi: estratto.movements.items
            .slice(0, q.limit)
            .map((m) => rigaMovimento(m, perId)),
        },
      };
    },
  });

/**
 * Tool soldi disponibili per questo utente: tre letture, o niente.
 *
 * Gate unico `canManageMoney` (= il gate dei service, vedi il commento in
 * testa al file). Nessun parametro `canWrite`: nel modulo soldi l'agente non
 * scrive, e questa firma è il posto dove quella decisione è visibile.
 */
export function buildSoldiTools(actor: AuthUser): AgentToolDef[] {
  if (!canManageMoney(actor)) return [];
  return [saldoContiTool(actor), listaMovimentiTool(actor), estrattoContoTool(actor)];
}

/** Oltre queste fatture la lista di finanza_personale si tronca (prima le da incassare). */
const FATTURE_PERSONALI_MAX = 20;

const finanzaPersonaleInput = z.object({
  anno: z.number().int().min(2000).max(2100).optional().describe("Anno (default: quello corrente)"),
});

function contoPersonale(c: SelectedAccount | null) {
  return c ? { nome: c.name, saldo: c.balance } : null;
}

const finanzaPersonaleTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "finanza_personale",
    kind: "read",
    description:
      "La finanza personale DELL'UTENTE (non dell'azienda) per un anno: emesso, incassato, " +
      "tasse da accantonare/versate/da versare, netto, aliquote, saldi dei suoi conti personale e " +
      "tasse, e le sue fatture personali (prima quelle da incassare). Solo lettura.",
    inputSchema: finanzaPersonaleInput,
    execute: async (input) => {
      const q = finanzaPersonaleInput.parse(input);
      const o = await getPersonalFinanceOverview(actor, { year: q.anno });
      // Da incassare prima: sono quelle su cui l'utente di solito chiede.
      const fatture = o.invoices
        .filter((i) => i.status !== "cancelled")
        .sort((a, b) => Number(b.status === "issued") - Number(a.status === "issued"));
      return {
        anno: o.year,
        valuta: DEFAULT_CURRENCY,
        totali: {
          emesso: o.stats.invoiced,
          incassato: o.stats.collected,
          incassatoPersonale: o.stats.collectedPersonal,
          incassatoAziendale: o.stats.collectedCompany,
          tasseAccantonate: o.stats.taxAccrued,
          tasseVersate: o.stats.taxPaid,
          tasseDaVersare: o.stats.taxDue,
          netto: o.stats.net,
        },
        aliquote: { personale: o.rates.personalTaxRate, aziendale: o.rates.companyTaxRate },
        conti: {
          personale: contoPersonale(o.accounts.personalMain),
          tasse: contoPersonale(o.accounts.personalTax),
        },
        fatture: {
          totale: fatture.length,
          elenco: fatture.slice(0, FATTURE_PERSONALI_MAX).map((i) => ({
            numero: i.number,
            cliente: i.clientName,
            emessa: giorno(i.issueDate),
            importo: i.amount,
            valuta: i.currency,
            stato: i.status,
            incassata: giorno(i.paidAt),
          })),
        },
      };
    },
  });

/**
 * Finanza personale: un gruppo a parte, col gate del suo modulo. I dati sono
 * sempre e solo dell'attore (il repository filtra su userId, nessun bypass).
 */
export function buildFinanzaPersonaleTools(actor: AuthUser): AgentToolDef[] {
  return canUsePersonalFinance(actor) ? [finanzaPersonaleTool(actor)] : [];
}
