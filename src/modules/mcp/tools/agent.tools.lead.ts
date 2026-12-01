import { z } from "zod";
import { LeadStatus } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, giorno, tool } from "./agent.toolkit";
import { canAccessCommunications } from "@/modules/communications/communication.permissions";
import { listLeadsToRecontact } from "@/modules/communications/communication.service";
import { getClient } from "@/modules/clients/client.service";
import { canManageLeads, canReadLeads } from "@/modules/leads/lead.permissions";
import {
  changeLeadStatus,
  convertLead,
  createLead,
  getLead,
  listLeadContacts,
  listLeads,
  updateLead,
} from "@/modules/leads/lead.service";

/**
 * Gruppo LEAD del registro dei tool dell'agente in-app: la pipeline dei
 * potenziali clienti (elenco, scheda, CRUD e conversione in cliente).
 *
 * Vale tutto quello che è documentato in testa a agent.tools.ts — adattatori
 * sottili sopra i service, proiezioni compatte, errori che insegnano la mossa
 * dopo, descrizioni italiane curate perché sono il meccanismo con cui il
 * modello sceglie il tool. Gli attrezzi condivisi stanno in agent.toolkit.ts
 * (mai un import da agent.tools.ts: sarebbe un ciclo).
 *
 * Due cose meritano di essere dette qui, perché non si vedono dal codice
 * chiamante:
 *  - il cambio di stato in pipeline ha il suo flusso (`changeLeadStatus`) e
 *    resta separato dall'update generico dentro `aggiorna_lead`;
 *  - `updateLead` accetta `expectedUpdatedAt` (concorrenza ottimistica, lo
 *    stesso token della UI): lo passa il tool leggendo il lead, non il
 *    modello — vedi il commento in `aggiorna_lead`.
 */

/* ── Letture ── */

const listaLeadInput = z.object({
  status: z
    .nativeEnum(LeadStatus)
    .optional()
    .describe(
      "Solo i lead in questo stato di pipeline: new, contacted, meeting_scheduled, " +
        "quote_sent, won, lost, not_interested, archived",
    ),
  search: z.string().optional().describe("Ricerca su azienda, referente ed email"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_lead",
    kind: "read",
    description:
      "Elenca i lead (potenziali clienti) della pipeline, con filtri per stato e testo " +
      "libero. Usalo per domande su quanti/quali potenziali abbiamo e su come sono " +
      "distribuiti in pipeline. Il campo `totale` dice quanti sono in tutto: se supera le " +
      "righe restituite, dillo all'utente invece di far passare l'elenco per completo. " +
      "Per l'anagrafica di UNO solo usa `scheda_lead`: fonte, note e contatti stanno lì.",
    inputSchema: listaLeadInput,
    execute: async (input) => {
      const q = listaLeadInput.parse(input);
      const result = await listLeads(actor, {
        status: q.status,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      return {
        totale: result.total,
        lead: result.items.map((l) => ({
          id: l.id,
          azienda: l.companyName,
          stato: l.status,
          creato: giorno(l.createdAt),
          // Chiavi presenti solo se valorizzate: meno rumore nel contesto del
          // modello. La riga di lista non porta `source` né `currency` (non
          // sono nella proiezione del repository): li dà `scheda_lead`.
          ...(l.email ? { email: l.email } : {}),
          ...(l.estimatedValue !== null ? { valoreStimato: l.estimatedValue } : {}),
          ...(l.convertedClientId ? { convertitoInCliente: l.convertedClientId } : {}),
        })),
      };
    },
  });

const ricontattareLeadInput = z.object({
  days: z.coerce
    .number()
    .int()
    .min(0)
    .max(3650)
    .default(30)
    .describe("Giorni minimi di silenzio perché un lead compaia (default 30)"),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

const ricontattareLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lead_da_ricontattare",
    kind: "read",
    description:
      "Lead ancora aperti che non sentiamo da almeno N giorni, ordinati dal contatto più " +
      "vecchio; i mai contattati in coda. È l'aggregato già calcolato dal database: non " +
      "incrociare a mano lista_lead e comunicazioni. L'elenco è troncato a limit.",
    inputSchema: ricontattareLeadInput,
    execute: async (input) => {
      const q = ricontattareLeadInput.parse(input);
      const righe = await listLeadsToRecontact(actor, q);
      return {
        lead: righe.map((r) => ({
          id: r.leadId,
          referente: r.leadName,
          azienda: r.companyName,
          stato: r.status,
          ultimoContatto: giorno(r.lastContactAt),
          giorniDiSilenzio: r.daysSince,
        })),
      };
    },
  });

/** Nome del cliente nato dalla conversione, o null se non è accessibile. */
async function nomeClienteSeAccessibile(
  actor: AuthUser,
  clientId: string,
): Promise<string | null> {
  try {
    return (await getClient(actor, clientId)).name;
  } catch {
    return null;
  }
}

const schedaLeadInput = z.object({
  leadId: z.string().min(1).describe("Id del lead (da `cerca` o `lista_lead`)"),
});const schedaLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "scheda_lead",
    kind: "read",
    description:
      "La scheda di un lead in una chiamata sola: anagrafica (azienda, referente, email, " +
      "telefono, fonte, valore stimato), stato in pipeline, note e contatti conosciuti. " +
      "Preferiscila a più chiamate separate quando la domanda riguarda un potenziale " +
      "specifico. Se il lead è già stato convertito lo dichiara, con l'id del cliente nato " +
      "dalla conversione: da quel momento la storia continua sul cliente, quindi usa " +
      "`scheda_cliente` e non i tool dei lead.",
    inputSchema: schedaLeadInput,
    execute: async (input) => {
      const { leadId } = schedaLeadInput.parse(input);
      // Prima il lead (esistenza e permessi), poi i suoi contatti.
      const lead = await getLead(actor, leadId);
      const contatti = await listLeadContacts(actor, leadId);

      return {
        anagrafica: {
          id: lead.id,
          azienda: lead.companyName,
          referente: lead.name,
          stato: lead.status,
          email: lead.email,
          telefono: lead.phone,
          fonte: lead.source,
          valoreStimato: lead.estimatedValue,
          valuta: lead.currency,
          creato: giorno(lead.createdAt),
        },
        note: lead.notes,
        contatti: contatti.map((c) => ({
          nome: [c.firstName, c.lastName].filter(Boolean).join(" "),
          email: c.email,
          telefono: c.phone,
          ruolo: c.role,
        })),
        ...(lead.convertedClientId
          ? {
              conversione: {
                nota: "già convertito in cliente",
                // Nome leggibile oltre all'id (regola 4: mai id grezzi nel
                // testo); se il cliente non è accessibile resta il solo id.
                cliente: {
                  id: lead.convertedClientId,
                  nome: await nomeClienteSeAccessibile(actor, lead.convertedClientId),
                },
              },
            }
          : {}),
      };
    },
  });

/* ── Scritture ── */

const contattoLeadInput = z.object({
  firstName: z.string().min(1).max(120).describe("Nome del contatto (obbligatorio)"),
  lastName: z.string().max(120).optional().describe("Cognome"),
  role: z.string().max(200).optional().describe("Ruolo: es. titolare, CTO, ufficio acquisti"),
  email: z.string().email().optional(),
  phone: z.string().max(200).optional(),
  isPrimary: z.boolean().optional().describe("true se è il contatto principale del lead"),
});

const creaLeadInput = z.object({
  companyName: z.string().min(1).max(200).describe("Azienda / ragione sociale (obbligatoria)"),
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Nome con cui ci riferiamo al lead, se diverso dall'azienda (default: l'azienda)"),
  email: z.string().email().optional().describe("Email principale del lead"),
  phone: z.string().max(200).optional(),
  source: z
    .string()
    .max(200)
    .optional()
    .describe("Come è arrivato: passaparola, sito, LinkedIn, fiera… (solo se l'utente lo dice)"),
  status: z
    .nativeEnum(LeadStatus)
    .optional()
    .describe("Stato iniziale in pipeline; se non lo indichi nasce `new`"),
  estimatedValue: z.coerce
    .number()
    .min(0)
    .optional()
    .describe("Valore stimato in EUR: mettilo solo se l'utente lo indica, non stimarlo tu"),
  notes: z.string().max(2000).optional().describe("Note libere sul potenziale"),
  contacts: z
    .array(contattoLeadInput)
    .max(5)
    .optional()
    .describe("Contatti conosciuti: alla conversione seguono il cliente"),
});

const creaLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_lead",
    kind: "write",
    description:
      "Inserisce un nuovo lead (potenziale cliente) in pipeline: nasce in stato `new` se non " +
      "specifichi altro. Usalo SOLO quando l'utente chiede esplicitamente di registrare un " +
      "potenziale; prima verifica con `cerca` che non esista già, come lead o come cliente — " +
      "un doppione in pipeline è peggio di un lead mancante. Puoi passare i contatti " +
      "conosciuti (nome, email, telefono, ruolo). Riporta poi nel testo l'azienda registrata.",
    inputSchema: creaLeadInput,
    execute: async (input) => {
      const q = creaLeadInput.parse(input);
      const l = await createLead(actor, q);
      return {
        creato: { id: l.id, azienda: l.companyName, referente: l.name, stato: l.status },
      };
    },
  });

const aggiornaLeadInput = z.object({
  leadId: z.string().min(1).describe("Id del lead (da `cerca` o `lista_lead`)"),
  companyName: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200).optional().describe("Nome/referente del lead"),
  email: z.string().email().optional(),
  phone: z.string().max(200).optional(),
  source: z.string().max(200).optional().describe("Fonte del contatto"),
  estimatedValue: z.coerce.number().min(0).optional().describe("Nuovo valore stimato in EUR"),
  notes: z.string().max(2000).optional().describe("Nuove note: SOSTITUISCONO quelle attuali"),
  status: z
    .nativeEnum(LeadStatus)
    .optional()
    .describe(
      "Nuovo stato in pipeline (new, contacted, meeting_scheduled, quote_sent, won, lost, " +
        "not_interested, archived): passa dal flusso dedicato al cambio di stato",
    ),
});

const aggiornaLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_lead",
    kind: "write",
    description:
      "Aggiorna un lead esistente (azienda, referente, email, telefono, fonte, valore " +
      "stimato, note) e/o il suo stato in pipeline. Passa SOLO i campi da cambiare: quelli " +
      "che ometti restano come sono. Usalo SOLO quando l'utente chiede esplicitamente la " +
      "modifica — tipicamente per avanzare lo stato dopo una call. Attenzione: portare lo " +
      "stato a `won` NON crea il cliente; per quello serve `converti_lead`. Riporta nel testo " +
      "cosa hai cambiato.",
    inputSchema: aggiornaLeadInput,
    execute: async (input) => {
      const { leadId, status, ...campi } = aggiornaLeadInput.parse(input);
      // Questa lettura non è di comodo: `updateLead` accetta
      // `expectedUpdatedAt`, il token di concorrenza ottimistica che la UI
      // manda col form. Lo prende il tool dal lead appena letto — il modello
      // non deve né conoscerlo né inventarlo — così una modifica arrivata nel
      // frattempo da un'altra parte fa CONFLICT (l'agente rilegge e ritenta)
      // invece di essere sovrascritta al buio.
      let corrente = await getLead(actor, leadId);
      if (Object.keys(campi).length > 0) {
        corrente = await updateLead(actor, leadId, {
          ...campi,
          expectedUpdatedAt: corrente.updatedAt,
        });
      }
      // Lo stato ha il suo flusso dedicato: mai infilarlo nell'update generico.
      if (status) corrente = await changeLeadStatus(actor, leadId, { status });
      return {
        aggiornato: {
          id: corrente.id,
          azienda: corrente.companyName,
          stato: corrente.status,
          valoreStimato: corrente.estimatedValue,
          valuta: corrente.currency,
        },
      };
    },
  });

const convertiLeadInput = z.object({
  leadId: z.string().min(1).describe("Id del lead da convertire (da `cerca` o `lista_lead`)"),
});

const convertiLeadTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "converti_lead",
    kind: "write",
    description:
      "Converte un lead in cliente: crea il Cliente con i dati del lead, gli sposta i " +
      "contatti, collega il lead al cliente creato (`convertedClientId`, stato `won`) e " +
      "registra audit e timeline. È a senso unico e non ripetibile — un lead già convertito " +
      "risponde CONFLICT — quindi usala SOLO quando l'utente chiede esplicitamente di " +
      "convertire il lead o di farne un cliente (se chiede solo di aggiornare lo stato, usa " +
      "`aggiorna_lead`). Riporta poi nel testo il cliente creato, nome e id: è quello che " +
      "serve per i tool dei clienti e per creare il primo progetto.",
    inputSchema: convertiLeadInput,
    execute: async (input) => {
      const { leadId } = convertiLeadInput.parse(input);
      const { lead, client } = await convertLead(actor, leadId);
      return {
        lead: {
          id: lead.id,
          azienda: lead.companyName,
          stato: lead.status,
          convertitoInCliente: lead.convertedClientId,
        },
        cliente: { id: client.id, nome: client.name },
      };
    },
  });

/**
 * I tool del gruppo lead offerti a questo utente.
 *
 * Doppio cancello, come nel resto del registro: qui si decide solo che cosa
 * viene OFFERTO al modello (un tool che risponderebbe solo "permesso negato"
 * non gli viene nemmeno mostrato), i service rifanno comunque i loro
 * controlli. Le letture seguono `canReadLeads`; scritture e cancellazione
 * chiedono il livello di scrittura dell'agente (`canWrite`, la chiave `agent`
 * per la chat in-app o `mcp` per il connettore) E `canManageLeads`.
 */
export function buildLeadTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  const tools: AgentToolDef[] = [];
  if (canReadLeads(actor)) {
    tools.push(listaLeadTool(actor), schedaLeadTool(actor));
    if (canAccessCommunications(actor)) tools.push(ricontattareLeadTool(actor));
  }
  if (canWrite && canManageLeads(actor)) {
    tools.push(
      creaLeadTool(actor),
      aggiornaLeadTool(actor),
      convertiLeadTool(actor),
    );
  }
  return tools;
}
