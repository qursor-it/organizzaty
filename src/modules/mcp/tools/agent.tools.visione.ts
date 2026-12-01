import { z } from "zod";
import { DEFAULT_CURRENCY } from "@/lib/money";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, giornoOra, tool } from "./agent.toolkit";
import { canReadClients } from "@/modules/clients/client.permissions";
import { getOverview } from "@/modules/dashboard/dashboard.service";
import { canReadForecast } from "@/modules/forecast/forecast.permissions";
import { getForecast } from "@/modules/forecast/forecast.service";
import { getClientTimeline } from "@/modules/timeline/timeline.service";

/**
 * Gruppo "visione d'insieme" del registro dell'agente: le tre viste aggregate
 * dell'app — quadro generale (dashboard), previsione di cassa e timeline di un
 * cliente. Tutte in sola lettura: sono proiezioni di dati che vivono altrove.
 *
 * Sono i tool da preferire alle domande larghe ("come stiamo andando?", "cosa
 * è successo con questo cliente?"): una chiamata sola al posto di cinque
 * elenchi da ricomporre a mano.
 *
 * Nessuno di questi service ha un gate proprio "tutto o niente":
 *  - `getOverview` decide da sé quali blocchi restituire (le parti economiche
 *    solo a chi ha lettura su almeno un modulo economico) → offerto a tutti,
 *    coi blocchi negati proiettati come "non accessibile", come fa
 *    scheda_cliente in agent.tools.ts;
 *  - `getForecast` richiede `forecast:read` → gate `canReadForecast`;
 *  - `getClientTimeline` richiede la lettura clienti e filtra da sé gli eventi
 *    economici e le note non visibili → gate `canReadClients`.
 */

/** Stessa parola di scheda_cliente per un blocco che i permessi negano. */
const NON_ACCESSIBILE = "non accessibile";

/** Oltre questa soglia il dettaglio di un evento timeline viene troncato. */
const DETTAGLIO_MAX = 200;

function tronca(testo: string | null, max: number): string | null {
  if (!testo) return null;
  return testo.length > max ? `${testo.slice(0, max)}…` : testo;
}

/** Mesi di trend riportati: la serie completa (12) sarebbe rumore nel contesto. */
const TREND_MESI = 3;

const quadroGeneraleTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "quadro_generale",
    kind: "read",
    description:
      "Lo stato dell'azienda in una chiamata sola: economia (incassato, da incassare, " +
      "saldo conti, spese), pipeline commerciale (lead per stato, valore dei preventivi " +
      "inviati), lavoro in corso e contatori delle scadenze. È il tool giusto per le " +
      "domande larghe ('come stiamo andando', 'facciamo il punto'). I blocchi economici " +
      "arrivano solo a chi ha accesso a quei moduli: dove leggi 'non accessibile' dillo " +
      "e non provare a stimarli da altri tool. Del trend mensile arrivano solo gli " +
      `ultimi ${TREND_MESI} mesi.`,
    inputSchema: z.object({}),
    execute: async () => {
      const o = await getOverview(actor);
      return {
        economia: o.economics
          ? {
              incassato: o.economics.cashedIn,
              daIncassare: o.economics.outstanding,
              saldoConti: o.economics.accountsBalance,
              spese: o.economics.totalExpenses,
              valuta: DEFAULT_CURRENCY,
            }
          : NON_ACCESSIBILE,
        pipeline: o.pipeline
          ? {
              leadPerStato: o.pipeline.leadsByStatus.map((l) => ({
                stato: l.status,
                quanti: l.count,
              })),
              valorePreventiviInviati: o.pipeline.quotesSentValue,
              valuta: DEFAULT_CURRENCY,
            }
          : NON_ACCESSIBILE,
        trendUltimiMesi: o.trend
          ? o.trend.slice(-TREND_MESI).map((m) => ({
              mese: m.month,
              incassi: m.incassi,
              spese: m.spese,
            }))
          : NON_ACCESSIBILE,
        lavoro: {
          taskApertiMiei: o.work.myOpenTasks,
          progettiAttivi: o.work.activeProjects,
          // Solo i conteggi: per i task fermi uno per uno c'è quadro_task.
          taskFermi: { miei: o.staleTasks.mine.length, tutti: o.staleTasks.all.length },
        },
        scadenze: o.counters
          ? {
              taskInScadenza: o.counters.tasksDue,
              fattureScadute: o.counters.invoicesOverdue,
              preventiviInScadenza: o.counters.quotesExpiring,
              incassiAttesi: o.counters.paymentsExpected,
            }
          : NON_ACCESSIBILE,
      };
    },
  });

const previsioneInput = z.object({
  mesi: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .default(6)
    .describe("Quanti mesi di previsione (1-60, default 6)"),
});

const previsioneTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "previsione_finanziaria",
    kind: "read",
    description:
      "La previsione di cassa mese per mese: saldo iniziale, entrate e uscite previste, " +
      "saldo a fine mese. Tiene dentro fatture da incassare, incassi attesi, costi fissi " +
      "e incassi ricorrenti (i preventivi ancora aperti restano fuori, come nella UI). " +
      "È una STIMA sul futuro, non un dato storico: per i soldi che ci sono davvero usa " +
      "saldo_conti. Il campo `negativo` segnala un mese che chiude sotto zero: se ce n'è " +
      "uno, dillo esplicitamente.",
    inputSchema: previsioneInput,
    execute: async (input) => {
      const q = previsioneInput.parse(input);
      const f = await getForecast(actor, { months: q.mesi });
      return {
        saldoIniziale: f.startingBalance,
        valuta: DEFAULT_CURRENCY,
        mesi: f.months.map((m) => ({
          mese: m.month,
          entratePreviste: m.inflows,
          uscitePreviste: m.outflows,
          saldoFineMese: m.endBalance,
          negativo: m.negative,
        })),
      };
    },
  });

const timelineInput = z.object({
  clientId: z.string().min(1).describe("Id del cliente (da `cerca`)"),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(100)
    .default(30)
    .describe("Quanti eventi riportare, dai più recenti (default 30)"),
});

const timelineClienteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "timeline_cliente",
    kind: "read",
    description:
      "La storia di un cliente in ordine di tempo: creazione e cambi di stato, note, " +
      "preventivi, fatture, incassi, movimenti soldi, eventi calendario, comunicazioni. " +
      "Usala per 'cosa è successo con questo cliente' e per ricostruire una cronologia; " +
      "per la fotografia di oggi (contatti, progetti, task aperti) usa scheda_cliente. " +
      "Gli eventi sui moduli che l'utente non può leggere e le note che non gli sono " +
      "visibili non compaiono: la timeline è già filtrata, non è un elenco parziale da " +
      "completare altrove. `totale` dice quanti eventi ci sono in tutto.",
    inputSchema: timelineInput,
    execute: async (input) => {
      const q = timelineInput.parse(input);
      // Il service restituisce la timeline intera (già filtrata per permessi e
      // privacy): il taglio è qui, e `totale` dice cosa resta fuori.
      const eventi = await getClientTimeline(actor, q.clientId);
      return {
        totale: eventi.length,
        eventi: eventi.slice(0, q.limit).map((e) => ({
          quando: giornoOra(e.occurredAt),
          tipo: e.type,
          titolo: e.title,
          dettaglio: tronca(e.description, DETTAGLIO_MAX),
          autore: e.createdByName,
        })),
      };
    },
  });

/**
 * Tool di visione d'insieme disponibili per questo utente. Il quadro generale
 * è per chiunque usi la chat (si auto-limita da dentro); previsione e timeline
 * seguono i permessi dei rispettivi moduli sorgente. Tutti di classe `read`:
 * qui non si scrive niente, si guarda.
 */
export function buildVisioneTools(actor: AuthUser): AgentToolDef[] {
  const tools: AgentToolDef[] = [quadroGeneraleTool(actor)];
  if (canReadForecast(actor)) tools.push(previsioneTool(actor));
  if (canReadClients(actor)) tools.push(timelineClienteTool(actor));
  return tools;
}
