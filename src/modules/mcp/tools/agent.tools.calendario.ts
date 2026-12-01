import { displayUserName } from "@/lib/user-name";
import { z } from "zod";
import { ParticipantStatus } from "@/generated/prisma/client";
import { addDaysToKey, dayKeyInTz, utcToWallInput, wallTimeToUtc } from "@/lib/datetime";
import type { AuthUser } from "@/lib/permissions";
import {
  type AgentToolDef,
  nomiPerTask,
  nomiUtenti,
  risolviAssegnatario,
  tool,
} from "./agent.toolkit";
import { canManageCalendar } from "@/modules/calendar/calendar.permissions";
import {
  createEvent,
  getEvent,
  listEvents,
  respondToEvent,
  updateEvent,
} from "@/modules/calendar/calendar.service";
import { canReadLeads } from "@/modules/leads/lead.permissions";
import { getLead } from "@/modules/leads/lead.service";

/**
 * Gruppo CALENDARIO del registro tool dell'agente in-app. Le regole di stile
 * (proiezioni compatte, errori che insegnano la mossa dopo, descrizioni
 * italiane curate come meccanismo di scelta del tool) sono quelle documentate
 * in testa a agent.tools.ts; gli attrezzi condivisi stanno in agent.toolkit.ts.
 * Qui dentro solo adattatori sottili sopra calendar.service: validazione,
 * permessi, timeline e notifiche restano dove sono sempre stati.
 *
 * ORARI — il punto delicato di questo gruppo. La regola di progetto è "date
 * salvate in UTC, mostrate in Europe/Rome", e l'utente in chat scrive e rilegge
 * orari italiani ("spostala alle 15"). Quindi:
 *  - in INGRESSO "YYYY-MM-DD HH:mm" è ora di parete italiana e passa da
 *    `wallTimeToUtc` (@/lib/datetime): è ESATTAMENTE la funzione che la Server
 *    Action del calendario applica ai campi `datetime-local`, quindi per lo
 *    stesso orario agente e UI producono lo stesso istante, con CET/CEST
 *    risolta dal fuso e non da un offset fisso;
 *  - in USCITA si riformatta in ora italiana con `utcToWallInput`, la stessa
 *    che riempie quei campi nella UI.
 *
 * Da qui l'unica deviazione dal toolkit: `giornoOra()` formatta in UTC, e su
 * queste entità l'orario è il dato che l'utente rilegge. Un evento creato
 * "alle 15" che torna "13:00" d'estate è un errore visibile — e il modello
 * proverebbe a "correggerlo", riscrivendo un orario giusto. `oraItaliana()` ha
 * la stessa forma ("YYYY-MM-DD HH:mm") e lo stesso trattamento dei null di
 * `giornoOra()`: cambia solo il fuso.
 */

/* ── Orari: conversione e forme accettate ── */

/** Ora di parete italiana con i minuti: "YYYY-MM-DD HH:mm". */
const ORA_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
/** Solo il giorno, per i filtri di finestra: "YYYY-MM-DD". */
const GIORNO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD HH:mm" in ora italiana → istante UTC. DST-aware (vedi testa file). */
export function oraItalianaToUtc(wall: string): Date {
  return wallTimeToUtc(wall.replace(" ", "T"));
}

/** Istante UTC → "YYYY-MM-DD HH:mm" in ora italiana (o null). */
export function oraItaliana(d: Date | null | undefined): string | null {
  return d ? utcToWallInput(d).replace("T", " ") : null;
}

/** Campo orario dei tool: stessa forma e stesso messaggio d'errore ovunque. */
export function oraInput(descrizione: string) {
  return z
    .string()
    .regex(ORA_RE, 'Orario nel formato "YYYY-MM-DD HH:mm" (ora italiana)')
    .describe(descrizione);
}

/** Quanti giorni copre la finestra di default di `lista_eventi`. */
const FINESTRA_GIORNI = 14;

/** Oltre questi partecipanti la riga elenca i primi e conta i restanti. */
const PARTECIPANTI_IN_LISTA = 6;

const PARTECIPANTI_DESCRIZIONE =
  "Partecipanti interni: array di id utente, con 'me' per l'utente corrente (usalo " +
  "quando dice 'mettici anche me', senza chiedergli l'id). L'elenco passato " +
  "SOSTITUISCE quello attuale.";

/**
 * "me" nei partecipanti si risolve qui, come per gli assegnatari dei task, e
 * l'insieme si deduplica: "me" più il proprio id è la stessa persona due
 * volte, e la coppia (evento, utente) è unica a livello di database.
 */
function risolviPartecipanti(
  actor: AuthUser,
  ids: string[] | undefined,
): string[] | undefined {
  if (!ids) return undefined;
  return [...new Set(ids.map((id) => risolviAssegnatario(actor, id) ?? id))];
}

interface RigaEvento {
  id: string;
  titolo: string;
  inizio: string | null;
  fine: string | null;
  tuttoIlGiorno: boolean;
  cliente: string | null;
  progetto: string | null;
  partecipanti: string[];
  altriPartecipanti?: number;
}

/* ── Letture ── */

const listaEventiInput = z.object({
  from: z
    .string()
    .regex(GIORNO_RE)
    .optional()
    .describe("Primo giorno della finestra, YYYY-MM-DD compreso (default: oggi)"),
  to: z
    .string()
    .regex(GIORNO_RE)
    .optional()
    .describe(`Ultimo giorno, YYYY-MM-DD compreso (default: oggi + ${FINESTRA_GIORNI} giorni)`),
  clientId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo gli eventi collegati a questo cliente (id da `cerca`)"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaEventiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_eventi",
    kind: "read",
    description:
      "Gli eventi del calendario in una finestra di giorni, dal primo in ordine di orario. " +
      `Senza filtri copre da oggi ai prossimi ${FINESTRA_GIORNI} giorni: passa from/to solo ` +
      "se serve un altro periodo (es. la settimana scorsa). Gli orari sono in ora italiana. " +
      "Per descrizione, risposte dei partecipanti e ospiti esterni di UN evento usa poi " +
      "leggi_evento con l'id. Il campo `totale` dice quanti sono in tutto nel periodo: se " +
      "supera le righe restituite, dillo all'utente.",
    inputSchema: listaEventiInput,
    execute: async (input) => {
      const q = listaEventiInput.parse(input);
      // "Oggi" è il giorno italiano, non quello UTC: a mezzanotte e mezza a
      // Roma l'utente si aspetta ancora gli eventi di "oggi", non di ieri.
      const oggi = dayKeyInTz(new Date());
      const dal = q.from ?? oggi;
      const al = q.to ?? addDaysToKey(oggi, FINESTRA_GIORNI);
      const [result, nomi] = await Promise.all([
        listEvents(actor, {
          from: oraItalianaToUtc(`${dal} 00:00`),
          to: oraItalianaToUtc(`${al} 23:59`),
          clientId: q.clientId,
          page: 1,
          pageSize: q.limit,
        }),
        nomiPerTask(actor),
      ]);
      const utenti = await nomiUtenti(result.items.flatMap((e) => e.participants.map((p) => p.userId)));

      const eventi: RigaEvento[] = result.items.map((e) => {
        const partecipanti = e.participants.map(
          (p) => displayUserName(utenti.get(p.userId)),
        );
        const riga: RigaEvento = {
          id: e.id,
          titolo: e.title,
          inizio: oraItaliana(e.startAt),
          fine: oraItaliana(e.endAt),
          tuttoIlGiorno: e.allDay,
          cliente: e.clientId ? (nomi.cliente.get(e.clientId) ?? null) : null,
          progetto: e.projectId ? (nomi.progetto.get(e.projectId) ?? null) : null,
          partecipanti: partecipanti.slice(0, PARTECIPANTI_IN_LISTA),
        };
        if (partecipanti.length > PARTECIPANTI_IN_LISTA) {
          riga.altriPartecipanti = partecipanti.length - PARTECIPANTI_IN_LISTA;
        }
        return riga;
      });
      // La finestra effettivamente interrogata torna nel payload: il modello
      // deve poter dire "nei prossimi 14 giorni" senza ricostruirla a mente.
      return { totale: result.total, finestra: { dal, al }, eventi };
    },
  });

const leggiEventoInput = z.object({
  eventId: z.string().min(1).describe("Id dell'evento (da lista_eventi)"),
});

const leggiEventoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_evento",
    kind: "read",
    description:
      "Il dettaglio completo di un evento: descrizione, partecipanti interni con la loro " +
      "risposta all'invito (invited = non ha ancora risposto), ospiti esterni invitati per " +
      "email e collegamenti a cliente, lead e progetto. Usalo quando gli estremi elencati " +
      "da lista_eventi non bastano — per esempio per sapere chi ha confermato. Orari in ora " +
      "italiana.",
    inputSchema: leggiEventoInput,
    execute: async (input) => {
      const { eventId } = leggiEventoInput.parse(input);
      const e = await getEvent(actor, eventId);
      const [nomi, utenti] = await Promise.all([
        nomiPerTask(actor),
        nomiUtenti([...e.participants.map((p) => p.userId), ...(e.createdById ? [e.createdById] : [])]),
      ]);
      // Il lead non ha una mappa di opzioni come clienti e progetti: una
      // lettura singola solo se l'evento è davvero collegato a un lead e
      // l'utente li vede (un diniego sul lead non deve far fallire l'evento).
      const lead =
        e.leadId && canReadLeads(actor)
          ? await getLead(actor, e.leadId)
              .then((l) => l.companyName || l.name)
              .catch(() => null)
          : null;

      return {
        id: e.id,
        titolo: e.title,
        descrizione: e.description,
        inizio: oraItaliana(e.startAt),
        fine: oraItaliana(e.endAt),
        tuttoIlGiorno: e.allDay,
        partecipanti: e.participants.map((p) => ({
          nome: displayUserName(utenti.get(p.userId)),
          risposta: p.status,
        })),
        ospitiEsterni: e.externalGuestEmails,
        collegamenti: {
          cliente: e.clientId ? (nomi.cliente.get(e.clientId) ?? null) : null,
          progetto: e.projectId ? (nomi.progetto.get(e.projectId) ?? null) : null,
          lead,
        },
        creatoDa: e.createdById ? displayUserName(utenti.get(e.createdById)) : null,
      };
    },
  });

/* ── Scritture. I service rifanno comunque i loro controlli: qui si decide
      cosa OFFRIRE al modello, non cosa è permesso. ── */

/** Le stringhe "YYYY-MM-DD HH:mm" si ordinano da sole: confronto lessicografico = cronologico. */
const INIZIO_FINE = { message: "L'inizio deve precedere la fine", path: ["endAt"] };

const creaEventoInput = z
  .object({
    title: z.string().min(1).max(300).describe("Titolo dell'evento"),
    description: z.string().max(5000).optional(),
    startAt: oraInput("Inizio, ora italiana: YYYY-MM-DD HH:mm"),
    endAt: oraInput("Fine, ora italiana: YYYY-MM-DD HH:mm"),
    allDay: z
      .boolean()
      .default(false)
      .describe("true per un evento di giornata intera: in quel caso usa 00:00 → 23:59"),
    clientId: z.string().min(1).optional().describe("Cliente collegato (id da `cerca`)"),
    leadId: z.string().min(1).optional().describe("Lead collegato (id da `cerca`)"),
    projectId: z.string().min(1).optional().describe("Progetto collegato"),
    participantIds: z
      .array(z.string().min(1))
      .optional()
      .describe(PARTECIPANTI_DESCRIZIONE),
    externalGuestEmails: z
      .array(z.string().email())
      .optional()
      .describe("Email di invitati esterni (non utenti HUB)"),
  })
  .refine((d) => d.startAt < d.endAt, INIZIO_FINE);

const creaEventoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_evento",
    kind: "write",
    description:
      "Crea un evento sul calendario condiviso. Usalo SOLO quando l'utente chiede " +
      "esplicitamente di fissare o segnare qualcosa in calendario. Gli orari che passi sono " +
      "intesi come ORA ITALIANA, come li dice l'utente: non convertirli tu. I partecipanti " +
      "interni vengono avvisati con una notifica. Se invece l'orario è ancora da concordare, " +
      "usa crea_proposta_call e non un evento a caso.",
    inputSchema: creaEventoInput,
    execute: async (input) => {
      const q = creaEventoInput.parse(input);
      const e = await createEvent(actor, {
        title: q.title,
        description: q.description,
        startAt: oraItalianaToUtc(q.startAt),
        endAt: oraItalianaToUtc(q.endAt),
        allDay: q.allDay,
        clientId: q.clientId,
        leadId: q.leadId,
        projectId: q.projectId,
        participantIds: risolviPartecipanti(actor, q.participantIds),
        externalGuestEmails: q.externalGuestEmails,
      });
      return {
        creato: {
          id: e.id,
          titolo: e.title,
          inizio: oraItaliana(e.startAt),
          fine: oraItaliana(e.endAt),
        },
      };
    },
  });

const aggiornaEventoInput = z
  .object({
    eventId: z.string().min(1).describe("Id dell'evento (da lista_eventi)"),
    title: z.string().min(1).max(300).optional(),
    description: z.string().max(5000).optional(),
    startAt: oraInput("Nuovo inizio, ora italiana: YYYY-MM-DD HH:mm").optional(),
    endAt: oraInput("Nuova fine, ora italiana: YYYY-MM-DD HH:mm").optional(),
    allDay: z.boolean().optional(),
    clientId: z
      .string()
      .optional()
      .describe("Nuovo cliente collegato; stringa vuota per togliere il collegamento"),
    leadId: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
    participantIds: z
      .array(z.string().min(1))
      .optional()
      .describe(PARTECIPANTI_DESCRIZIONE),
    externalGuestEmails: z
      .array(z.string().email())
      .optional()
      .describe("Nuovo elenco di ospiti esterni: SOSTITUISCE quello attuale"),
  })
  .refine((d) => !d.startAt || !d.endAt || d.startAt < d.endAt, INIZIO_FINE);

const aggiornaEventoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_evento",
    kind: "write",
    description:
      "Modifica un evento esistente (titolo, orari, collegamenti, partecipanti). Passa SOLO " +
      "i campi da cambiare; per spostare un evento passa ENTRAMBI gli orari, in ora " +
      "italiana. Attenzione: participantIds e externalGuestEmails sostituiscono l'elenco " +
      "attuale, quindi per aggiungere una persona leggi prima l'evento con leggi_evento e " +
      "ripassa tutti gli altri.",
    inputSchema: aggiornaEventoInput,
    execute: async (input) => {
      const { eventId, startAt, endAt, participantIds, ...campi } =
        aggiornaEventoInput.parse(input);
      const e = await updateEvent(actor, eventId, {
        ...campi,
        startAt: startAt ? oraItalianaToUtc(startAt) : undefined,
        endAt: endAt ? oraItalianaToUtc(endAt) : undefined,
        participantIds: risolviPartecipanti(actor, participantIds),
      });
      return {
        aggiornato: {
          id: e.id,
          titolo: e.title,
          inizio: oraItaliana(e.startAt),
          fine: oraItaliana(e.endAt),
        },
      };
    },
  });

/**
 * `invited` è lo stato iniziale, non una risposta: al modello si offrono solo
 * i tre esiti che un invitato può davvero dare.
 */
const RISPOSTE = [
  ParticipantStatus.accepted,
  ParticipantStatus.declined,
  ParticipantStatus.tentative,
] as const;

const rispondiEventoInput = z.object({
  eventId: z.string().min(1).describe("Id dell'evento (da lista_eventi)"),
  risposta: z
    .enum(RISPOSTE)
    .describe("accepted (partecipo), declined (non partecipo), tentative (forse)"),
});

const rispondiEventoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "rispondi_evento",
    kind: "write",
    description:
      "Registra la risposta dell'UTENTE CORRENTE a un invito: accetta, rifiuta o si tiene in " +
      "dubbio. Vale solo per lui — non si può rispondere al posto di qualcun altro. Usalo " +
      "SOLO quando lo chiede esplicitamente ('conferma che ci sono', 'declina la riunione di " +
      "giovedì'), dopo aver individuato l'evento con lista_eventi.",
    inputSchema: rispondiEventoInput,
    execute: async (input) => {
      const { eventId, risposta } = rispondiEventoInput.parse(input);
      // Il titolo prima della scrittura: serve per dichiarare all'utente a
      // quale evento ha risposto, senza mostrargli l'id.
      const e = await getEvent(actor, eventId);
      await respondToEvent(actor, eventId, risposta);
      return { risposta: { evento: e.title, inizio: oraItaliana(e.startAt), stato: risposta } };
    },
  });

/**
 * Gate di offerta del gruppo. Il calendario non ha un livello "read" proprio:
 * `listEvents`/`getEvent` richiedono già `canManageCalendar` (livello write sul
 * modulo), quindi chi non lo passa vedrebbe solo errori e i tool non gli
 * vengono nemmeno offerti.
 */
export function buildCalendarioTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  if (!canManageCalendar(actor)) return [];
  const tools: AgentToolDef[] = [listaEventiTool(actor), leggiEventoTool(actor)];
  if (!canWrite) return tools;
  tools.push(
    creaEventoTool(actor),
    aggiornaEventoTool(actor),
    rispondiEventoTool(actor),
  );
  return tools;
}
