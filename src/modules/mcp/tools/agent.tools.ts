import { displayUserName } from "@/lib/user-name";
import { z } from "zod";
import {
  ClientStatus,
  ClientType,
  ExpenseStatus,
  FixedCostFrequency,
  PaymentMethod,
  PaymentStatus,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
  TaskType,
} from "@/generated/prisma/client";
import { markdownToHtml } from "@/lib/collab/markdown";
import { ValidationError } from "@/lib/errors";
import { htmlToPlainText } from "@/lib/pdf/html-to-text";
import type { AuthUser } from "@/lib/permissions";
import {
  ASSEGNATARIO_DESCRIZIONE,
  type AgentToolDef,
  giorno,
  giornoOra,
  nomiPerTask,
  nomiUtenti,
  risolviAssegnatario,
  risolviEntityId,
  tool,
} from "./agent.toolkit";
import { buildCalendarioTools } from "./agent.tools.calendario";
import { buildAttivitaTools } from "./agent.tools.attivita";
import { buildProposteTools } from "./agent.tools.proposte";
import { buildLeadTools } from "./agent.tools.lead";
import { buildPreventiviTools } from "./agent.tools.preventivi";
import { buildFattureTools } from "./agent.tools.fatture";
import { buildFinanzaPersonaleTools, buildSoldiTools } from "./agent.tools.soldi";
import { buildVisioneTools } from "./agent.tools.visione";
import { anteprimaNota, buildLettureTools } from "./agent.tools.letture";
import { canReadAudit } from "@/modules/audit/audit.permissions";
import { listAuditLogs } from "@/modules/audit/audit.service";
import { AUDIT_ENTITY_TYPES } from "@/modules/audit/audit.types";
import { canManageClients, canReadClients } from "@/modules/clients/client.permissions";
import {
  addContact,
  changeClientStatus,
  createClient,
  getClient,
  updateClient,
  updateContact,
} from "@/modules/clients/client.service";
import {
  getCommunication,
  listClientsToRecontact,
  listCommunicationsPage,
} from "@/modules/communications/communication.service";
import { canAccessCommunications } from "@/modules/communications/communication.permissions";
import { canManageEmailAccounts } from "@/modules/email-accounts/email-account.permissions";
import { listEmailHistoryPage } from "@/modules/email-accounts/email-account.service";
import { getTaskOverview } from "@/modules/dashboard/dashboard.service";
import { canReadInvoices } from "@/modules/invoices/invoice.permissions";
import { listInvoices } from "@/modules/invoices/invoice.service";
import { createComment } from "@/modules/comments/comment.service";
import { canCreateNotes } from "@/modules/notes/note.permissions";
import { createNote, getNote, listNotes, updateNote } from "@/modules/notes/note.service";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { canManageExpenses } from "@/modules/expenses/expense.permissions";
import {
  changeExpenseStatus,
  createExpense,
  listExpenses,
  updateExpense,
} from "@/modules/expenses/expense.service";
import { canManageFixedCosts } from "@/modules/fixed-costs/fixed-cost.permissions";
import {
  createFixedCost,
  listFixedCosts,
  updateFixedCost,
} from "@/modules/fixed-costs/fixed-cost.service";
import { canManagePayments } from "@/modules/payments/payment.permissions";
import {
  changePaymentStatus,
  createPayment,
  listPayments,
  updatePayment,
} from "@/modules/payments/payment.service";
import { canManageRecurringIncomes } from "@/modules/recurring-incomes/recurring-income.permissions";
import {
  createRecurringIncome,
  listRecurringIncomes,
  updateRecurringIncome,
} from "@/modules/recurring-incomes/recurring-income.service";
import { canManageProjects, canReadProjects } from "@/modules/projects/project.permissions";
import {
  createProject,
  listProjects,
  updateProject,
} from "@/modules/projects/project.service";
import { canReadQuotes } from "@/modules/quotes/quote.permissions";
import { listQuotes } from "@/modules/quotes/quote.service";
import { searchAll } from "@/modules/search/search.service";
import { canManageTasks, canReadTasks } from "@/modules/tasks/task.permissions";
import {
  addTimeEntry,
  createTask,
  ensurePersonalWorkspaceId,
  getTask,
  listSubtasks,
  listTasks,
  listTimeEntries,
  updateTask,
} from "@/modules/tasks/task.service";

/**
 * Registro dei tool dell'agente in-app (vedi docs/plans/agente-in-app-ai-sdk.md).
 *
 * Ogni tool è un adattatore sottile sopra un service esistente, chiuso
 * sull'`actor`: validazione, permessi e audit restano dove sono sempre stati.
 * Il registro è TypeScript puro, senza dipendenza dall'AI SDK — il ciclo
 * (agent.service.ts) lo adatta al formato della libreria; i test lo esercitano
 * senza nessun LLM.
 *
 * Tre regole di progetto, pagate sul campo dal predecessore Python (`agents/`):
 *  - proiezioni compatte: pochi campi, date ISO, mai il record intero;
 *  - errori che insegnano la mossa dopo, non stack trace;
 *  - descrizioni in italiano curate — sono il meccanismo con cui il modello
 *    sceglie il tool giusto, non documentazione accessoria.
 */

/* I tipi, l'involucro errori e le utilità condivise vivono in agent.toolkit.ts
   (condivisi coi gruppi agent.tools.<gruppo>.ts); le ri-esportazioni tengono
   validi gli import storici di agent.service.ts, mcp.tools.ts e dei test. */
export { conErroriDidattici, tool } from "./agent.toolkit";
export type { AgentToolDef, AgentToolKind } from "./agent.toolkit";

interface RigaTask {
  id: string;
  codice: string | null;
  titolo: string;
  stato: string;
  priorita: string;
  tipo: string | null;
  scadenza: string | null;
  assegnatario: string | null;
  cliente: string | null;
  progetto: string | null;
}

/** Campi di un task che servono a proiettarlo coi nomi al posto degli id. */
interface TaskDaProiettare {
  id: string;
  code: string | null;
  title: string;
  status: string;
  priority: string;
  type: string | null;
  dueDate: Date | null;
  assignedToId: string | null;
  clientId: string | null;
  projectId: string | null;
}

/** Proietta i task risolvendo assegnatario, cliente e progetto in nomi. */
async function proiettaTask(actor: AuthUser, tasks: TaskDaProiettare[]): Promise<RigaTask[]> {
  const [nomi, utenti] = await Promise.all([
    nomiPerTask(actor),
    nomiUtenti(tasks.flatMap((t) => (t.assignedToId ? [t.assignedToId] : []))),
  ]);
  return tasks.map((t) => ({
    id: t.id,
    codice: t.code,
    titolo: t.title,
    stato: t.status,
    priorita: t.priority,
    tipo: t.type ?? null,
    scadenza: giorno(t.dueDate),
    assegnatario: t.assignedToId ? displayUserName(utenti.get(t.assignedToId)) : null,
    cliente: t.clientId ? (nomi.cliente.get(t.clientId) ?? null) : null,
    progetto: t.projectId ? (nomi.progetto.get(t.projectId) ?? null) : null,
  }));
}

const cercaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "cerca",
    kind: "read",
    description:
      "Ricerca globale per nome/testo su clienti, lead, progetti, preventivi, fatture e comunicazioni. " +
      "È il punto di partenza per risolvere un nome in un'entità: usa l'id restituito " +
      "negli altri tool (scheda_cliente, lista_task…). Se i risultati sono più d'uno, " +
      "chiedi all'utente quale intende invece di scegliere a caso. NON copre task, note, " +
      "eventi e utenti: per quelli usa i tool dedicati (lista_task con search, lista_note, " +
      "lista_eventi, lista_utenti).",
    inputSchema: z.object({
      query: z.string().min(2).describe("Testo da cercare (nome cliente, titolo progetto, numero documento…)"),
    }),
    execute: async (input) => {
      const { query } = z.object({ query: z.string().min(2) }).parse(input);
      const r = await searchAll(actor, query, 5);
      const proietta = (hits: { id: string; label: string; sublabel?: string }[]) =>
        hits.map((h) => ({ id: h.id, nome: h.label, dettaglio: h.sublabel ?? null }));
      // Solo i facet non vuoti: meno rumore nel contesto del modello.
      const out: Record<string, unknown> = {};
      if (r.clients.length) out.clienti = proietta(r.clients);
      if (r.leads.length) out.lead = proietta(r.leads);
      if (r.projects.length) out.progetti = proietta(r.projects);
      if (r.quotes.length) out.preventivi = proietta(r.quotes);
      if (r.invoices.length) out.fatture = proietta(r.invoices);
      if (r.communications.length) out.comunicazioni = proietta(r.communications);
      return Object.keys(out).length ? out : { risultati: "nessuno" };
    },
  });

const quadroTaskTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "quadro_task",
    kind: "read",
    description:
      "Il quadro operativo dei task dell'utente in una chiamata sola: in ritardo, in scadenza " +
      "oggi e nella settimana, fermi da 7+ giorni, senza scadenza, carico degli altri e task " +
      "senza assegnatario. Usalo per domande su priorità, urgenze o carico di lavoro — è già " +
      "diviso per urgenza, non ricalcolare tu le fasce.",
    inputSchema: z.object({}),
    execute: async () => {
      const o = await getTaskOverview(actor);
      const riga = (t: {
        id: string;
        code: string | null;
        title: string;
        priority: string;
        dueDate: Date | null;
        clientName: string | null;
        projectName: string | null;
        columnName: string | null;
      }) => ({
        id: t.code ?? t.id,
        titolo: t.title,
        priorita: t.priority,
        scadenza: giorno(t.dueDate),
        cliente: t.clientName,
        progetto: t.projectName,
        colonna: t.columnName,
      });
      const gruppo = (items: Parameters<typeof riga>[0][]) => ({
        totale: items.length,
        primi: items.slice(0, 5).map(riga),
      });
      return {
        inRitardo: gruppo(o.overdue),
        oggi: gruppo(o.today),
        entro7Giorni: gruppo(o.week),
        fermiDa7Giorni: gruppo(o.stale),
        senzaScadenza: gruppo(o.undated),
        totaleMiei: o.mineTotal,
        carichiAltrui: o.others.map((p) => ({
          nome: p.name,
          aperti: p.open,
          inRitardo: p.overdue,
        })),
        senzaAssegnatario: gruppo(o.unassigned.items),
      };
    },
  });

const listaTaskInput = z.object({
  status: z
    .nativeEnum(TaskStatus)
    .optional()
    .describe("Filtra per stato (todo, in_progress, blocked, review, done, cancelled)"),
  priority: z
    .nativeEnum(TaskPriority)
    .optional()
    .describe("Filtra per priorità (low, medium, high, urgent)"),
  clientId: z.string().min(1).optional().describe("Solo i task di questo cliente (id da `cerca`)"),
  projectId: z.string().min(1).optional().describe("Solo i task di questo progetto"),
  soloMiei: z.boolean().optional().describe("true = solo i task assegnati all'utente corrente"),
  search: z.string().optional().describe("Ricerca libera nel titolo"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaTaskTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_task",
    kind: "read",
    description:
      "Elenca i task con filtri (stato, priorità, cliente, progetto, testo). Per il quadro " +
      "delle urgenze usa piuttosto quadro_task; questo serve per elenchi mirati. Il campo " +
      "`totale` dice quanti sono in tutto: se supera le righe restituite, dillo all'utente.",
    inputSchema: listaTaskInput,
    execute: async (input) => {
      const q = listaTaskInput.parse(input);
      const result = await listTasks(actor, {
        status: q.status,
        priority: q.priority,
        clientId: q.clientId,
        projectId: q.projectId,
        assignedToId: q.soloMiei ? actor.id : undefined,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      return { totale: result.total, task: await proiettaTask(actor, result.items) };
    },
  });

/** Oltre questa soglia la descrizione di un task viene troncata. */
const DESCRIZIONE_TASK_MAX = 8000;

/** Voci di tempo mostrate da leggi_task (le più recenti). */
const VOCI_ORE_MAX = 20;

const leggiTaskInput = z.object({
  taskId: z.string().min(1).describe("Codice del task (es. TASK-96, BOARD-44) o id"),
});

const leggiTaskTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_task",
    kind: "read",
    description:
      "Il dettaglio di UN task dal suo codice (es. TASK-96) o id: stato, priorità, tipo, " +
      "date, assegnatario, cliente, progetto, descrizione integrale in testo semplice e " +
      "subtask. Usalo quando l'utente nomina un task per codice — lista_task cerca solo nei " +
      "titoli e non restituisce la descrizione. Leggilo prima di riscrivere la descrizione " +
      "con aggiorna_task, che la SOSTITUISCE per intero.",
    inputSchema: leggiTaskInput,
    execute: async (input) => {
      const { taskId } = leggiTaskInput.parse(input);
      // getTask accetta anche il codice e rifà i controlli di accesso (un
      // task privato di un altro utente risulta inesistente).
      const t = await getTask(actor, taskId);
      const [[riga], subtask, voci] = await Promise.all([
        proiettaTask(actor, [t]),
        listSubtasks(actor, t.id),
        listTimeEntries(actor, t.id),
      ]);
      const testo = htmlToPlainText(t.description);
      return {
        ...riga,
        inizio: giorno(t.startDate),
        stimaOre: t.estimatedHours,
        oreSpese: t.actualHours,
        // Le più recenti prima (ordine del repository); il totale è oreSpese.
        voci: voci.slice(0, VOCI_ORE_MAX).map((v) => ({
          data: giorno(v.workedAt),
          minuti: v.minutes,
          nota: v.note,
          utente: v.userName,
        })),
        privato: t.ownerId !== null,
        // Troncamento dichiarato, come leggi_nota: il modello deve sapere che
        // non ha il testo intero prima di riscriverlo.
        descrizione: !testo
          ? null
          : testo.length > DESCRIZIONE_TASK_MAX
            ? `${testo.slice(0, DESCRIZIONE_TASK_MAX)}… [troncato]`
            : testo,
        subtask: subtask.map((s) => ({ titolo: s.title, fatto: s.done })),
        aggiornato: giorno(t.updatedAt),
      };
    },
  });

const schedaClienteInput = z.object({
  clientId: z.string().min(1).describe("Id del cliente (da `cerca`)"),
});

const schedaClienteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "scheda_cliente",
    kind: "read",
    description:
      "La scheda completa di un cliente in una chiamata sola: anagrafica, contatti (con id), progetti, " +
      "task aperti, preventivi e fatture (se hai accesso ai moduli economici), ultime " +
      "comunicazioni. Preferiscila a più chiamate separate quando la domanda riguarda un " +
      "cliente specifico. I blocchi sono limitati: max 20 progetti, 5 task aperti (col totale " +
      "vero), 10 preventivi, 10 fatture e le 3 comunicazioni più recenti; preventivi e " +
      "fatture arrivano senza id (per il dettaglio usa le loro liste).",
    inputSchema: schedaClienteInput,
    execute: async (input) => {
      const { clientId } = schedaClienteInput.parse(input);
      const cliente = await getClient(actor, clientId);

      const [progetti, task, preventivi, fatture, comunicazioni] = await Promise.all([
        canReadProjects(actor)
          ? listProjects(actor, { clientId, page: 1, pageSize: 20 })
          : Promise.resolve(null),
        canReadTasks(actor)
          ? listTasks(actor, { clientId, openOnly: true, page: 1, pageSize: 5 })
          : Promise.resolve(null),
        canReadQuotes(actor)
          ? listQuotes(actor, { clientId, page: 1, pageSize: 10 })
          : Promise.resolve(null),
        canReadInvoices(actor)
          ? listInvoices(actor, { clientId, page: 1, pageSize: 10 })
          : Promise.resolve(null),
        canAccessCommunications(actor)
          ? listCommunicationsPage(actor, { clientId, limit: 3 })
          : Promise.resolve(null),
      ]);

      return {
        anagrafica: {
          id: cliente.id,
          nome: cliente.name,
          tipo: cliente.type,
          stato: cliente.status,
          email: cliente.primaryEmail,
          telefono: cliente.phone,
          sito: cliente.website,
          citta: cliente.city,
        },
        contatti: cliente.contacts.map((c) => ({
          // L'id serve ad aggiorna_contatto.
          id: c.id,
          nome: [c.firstName, c.lastName].filter(Boolean).join(" "),
          email: c.email,
          telefono: c.phone,
          ruolo: c.role,
          principale: c.isPrimary,
        })),
        progetti: progetti
          ? progetti.items.map((p) => ({ id: p.id, nome: p.name, stato: p.status }))
          : "non accessibile",
        taskAperti: task
          ? {
              totale: task.total,
              primi: task.items.map((t) => ({
                id: t.code ?? t.id,
                titolo: t.title,
                stato: t.status,
                scadenza: giorno(t.dueDate),
              })),
            }
          : "non accessibile",
        preventivi: preventivi
          ? preventivi.items.map((q) => ({
              numero: q.number,
              titolo: q.title,
              stato: q.status,
              totale: q.totalAmount,
              valuta: q.currency,
            }))
          : "non accessibile",
        fatture: fatture
          ? fatture.items.map((f) => ({
              numero: f.number,
              stato: f.status,
              totale: f.totalAmount,
              scadenza: giorno(f.dueDate),
              valuta: f.currency,
            }))
          : "non accessibile",
        ultimeComunicazioni: comunicazioni
          ? comunicazioni.items.map((k) => ({
              data: giorno(k.occurredAt),
              tipo: k.kind,
              direzione: k.direction,
              oggetto: k.subject,
            }))
          : "non accessibile",
      };
    },
  });

const ricontattareInput = z.object({
  days: z.coerce
    .number()
    .int()
    .min(0)
    .max(3650)
    .default(30)
    .describe("Giorni minimi di silenzio perché un cliente compaia (default 30)"),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

const ricontattareTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "clienti_da_ricontattare",
    kind: "read",
    description:
      "Clienti attivi che non sentiamo da almeno N giorni, ordinati dal contatto più vecchio; " +
      "i mai contattati in coda. L'elenco è già calcolato e ordinato dal database: non " +
      "ricontrollare le date a mano, usa i campi daysSince/lastContactAt così come arrivano. " +
      "L'elenco è troncato a limit (default 20): non è il totale dei clienti in ritardo.",
    inputSchema: ricontattareInput,
    execute: async (input) => {
      const q = ricontattareInput.parse(input);
      const righe = await listClientsToRecontact(actor, q);
      return {
        clienti: righe.map((r) => ({
          id: r.clientId,
          nome: r.clientName,
          ultimoContatto: giorno(r.lastContactAt),
          giorniDiSilenzio: r.daysSince,
        })),
      };
    },
  });

// Note e Knowledge Base sono la stessa tabella divisa da `kind`: default NOTE,
// come nei service, così chi non lo passa continua a vedere le note operative.
const kindNotaInput = z
  .enum(["NOTE", "KNOWLEDGE"])
  .default("NOTE")
  .describe("Sezione: NOTE (note operative, default) o KNOWLEDGE (Knowledge Base)");

const listaNoteInput = z.object({
  kind: kindNotaInput,
  clientId: z.string().min(1).optional().describe("Solo le note di questo cliente"),
  search: z.string().optional().describe("Ricerca nel titolo e nel contenuto"),
  limit: z.coerce.number().int().positive().max(30).default(10),
});

const listaNoteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_note",
    kind: "read",
    description:
      "Elenca le note (titolo e anteprima), filtrabili per cliente o testo. Con " +
      "kind=KNOWLEDGE elenca le voci della Knowledge Base invece delle note operative. Le " +
      "note private di altri utenti non compaiono. Per il contenuto integrale usa leggi_nota.",
    inputSchema: listaNoteInput,
    execute: async (input) => {
      const q = listaNoteInput.parse(input);
      const result = await listNotes(actor, {
        kind: q.kind,
        clientId: q.clientId,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      return {
        totale: result.total,
        note: result.items.map((n) => ({
          id: n.id,
          titolo: n.title,
          // Anteprima corta: il contenuto integrale non serve per elencare.
          anteprima: anteprimaNota(n),
          aggiornata: giorno(n.updatedAt),
        })),
      };
    },
  });

const listaCartelleNoteInput = z.object({ kind: kindNotaInput });

const listaCartelleNoteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_cartelle_note",
    kind: "read",
    description:
      "Le cartelle visibili all'utente nell'albero delle note (kind=NOTE, default) o della " +
      "Knowledge Base (kind=KNOWLEDGE): id, nome e cartella madre. Serve a scegliere il " +
      "folderId di crea_nota; i due alberi sono separati.",
    inputSchema: listaCartelleNoteInput,
    execute: async (input) => {
      const q = listaCartelleNoteInput.parse(input);
      const cartelle = await listNoteFolders(actor, q.kind);
      return {
        cartelle: cartelle.map((c) => ({ id: c.id, nome: c.name, madre: c.parentId })),
      };
    },
  });

const listaComunicazioniInput = z
  .object({
    clientId: z.string().min(1).optional().describe("Id del cliente (da `cerca`)"),
    leadId: z.string().min(1).optional().describe("Id del lead (da `cerca` o lista_lead)"),
    limit: z.coerce.number().int().positive().max(20).default(10),
  })
  .refine((d) => !!d.clientId !== !!d.leadId, {
    message: "Indica esattamente uno tra clientId e leadId",
  });

const listaComunicazioniTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_comunicazioni",
    kind: "read",
    description:
      "Le comunicazioni registrate con un cliente o un lead (email, chiamate, meeting), dalla " +
      "più recente; il totale è quello vero, l'elenco è troncato a limit. Per sapere solo " +
      "QUANDO è stato l'ultimo contatto usa piuttosto clienti_da_ricontattare.",
    inputSchema: listaComunicazioniInput,
    execute: async (input) => {
      const q = listaComunicazioniInput.parse(input);
      const righe = await listCommunicationsPage(actor, {
        clientId: q.clientId,
        leadId: q.leadId,
        limit: q.limit,
      });
      return {
        totale: righe.total,
        comunicazioni: righe.items.map((k) => ({
          // L'id serve al modello per chiamare `leggi_comunicazione` dopo.
          id: k.id,
          data: giorno(k.occurredAt),
          tipo: k.kind,
          direzione: k.direction,
          oggetto: k.subject,
          autore: k.createdByName,
        })),
      };
    },
  });

const leggiComunicazioneInput = z.object({
  id: z
    .string()
    .min(1)
    .describe("Id della comunicazione (da lista_comunicazioni, lista_email o cerca)"),
});

/** Oltre questa soglia il corpo viene troncato: una mail lunga non deve mangiarsi il contesto. */
const CORPO_MAX = 4000;

const leggiComunicazioneTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_comunicazione",
    kind: "read",
    description:
      "Il contenuto completo di una comunicazione registrata (email, chiamata, meeting): " +
      "oggetto, mittente, destinatari e testo del messaggio. Usalo quando gli estremi " +
      "elencati da lista_comunicazioni o lista_email non bastano e serve leggere davvero " +
      "cosa c'è scritto. I corpi molto lunghi arrivano troncati.",
    inputSchema: leggiComunicazioneInput,
    execute: async (input) => {
      const q = leggiComunicazioneInput.parse(input);
      const k = await getCommunication(actor, q.id);
      return {
        data: giorno(k.occurredAt),
        tipo: k.kind,
        direzione: k.direction,
        oggetto: k.subject,
        da: k.fromAddress,
        a: k.toAddresses,
        autore: k.createdByName,
        corpo:
          k.body.length > CORPO_MAX
            ? `${k.body.slice(0, CORPO_MAX)}… [troncato]`
            : k.body,
      };
    },
  });

const listaEmailInput = z.object({
  solo_senza_match: z
    .boolean()
    .default(false)
    .describe("Solo le email non ancora collegate a un cliente/lead"),
  limit: z.coerce.number().int().positive().max(20).default(10),
});

const listaEmailTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_email",
    kind: "read",
    description:
      "Le email sincronizzate dagli account di posta dell'utente, dalla più recente, " +
      "comprese quelle rimaste senza cliente o lead collegato (che lista_comunicazioni, " +
      "partendo dal cliente, non può mostrare). `totale` è il totale vero, l'elenco è " +
      "troncato a limit. Qui ci sono solo gli estremi: per il testo usa " +
      "leggi_comunicazione con l'id.",
    inputSchema: listaEmailInput,
    execute: async (input) => {
      const q = listaEmailInput.parse(input);
      const { items, total } = await listEmailHistoryPage(actor, {
        onlyUnmatched: q.solo_senza_match,
        limit: q.limit,
      });
      return {
        totale: total,
        email: items.map((e) => ({
          id: e.id,
          data: giorno(e.occurredAt),
          direzione: e.direction,
          oggetto: e.subject,
          da: e.fromAddress,
          a: e.toAddresses,
          cliente: e.clientName ?? null,
        })),
      };
    },
  });

/* ── Scritture a basso rischio (solo col livello `write` del modulo agent).
      I service sottostanti rifanno comunque i loro controlli: il registro
      decide cosa OFFRIRE al modello, non cosa è permesso. ── */

const WORKSPACE_DESCRIZIONE =
  "Board kanban di destinazione (id da lista_workspace). Passalo quando l'utente vuole il " +
  "task su una board/kanban.";

/** Tetto di `createTaskSchema.description`, che conta l'HTML già convertito. */
const DESCRIZIONE_HTML_MAX = 5000;

const DESCRIZIONE_DESCRIZIONE =
  "Descrizione in markdown: elenchi con '- ', checklist con '- [ ] ', **grassetto**, " +
  "titoletti con '### ', link [testo](url). Viene convertita nel formato dell'editor: " +
  "non scrivere HTML.";

const TIPO_DESCRIZIONE =
  "Tipo del task: task (attività generica, il default), bug (qualcosa non funziona), " +
  "feature (funzionalità nuova o modifica), analysis (studio/indagine), idea. Deducilo " +
  "dalla richiesta quando è chiaro; se non lo passi il task nasce di tipo task.";

/**
 * Markdown del modello → HTML del campo collaborativo, come lo salverebbe
 * l'editor: senza conversione il testo finiva in un unico paragrafo, coi
 * simboli markdown a vista (TASK-95). "" resta "" (lo schema lo legge come
 * "non toccare"); il limite si controlla sull'HTML, che è ciò che si salva.
 */
function descrizioneHtml(markdown: string | undefined): string | undefined {
  if (markdown === undefined || !markdown.trim()) return markdown;
  const html = markdownToHtml(markdown);
  if (html.length > DESCRIZIONE_HTML_MAX) {
    throw new ValidationError(
      `descrizione troppo lunga una volta formattata (${html.length} caratteri, massimo ` +
        `${DESCRIZIONE_HTML_MAX}): accorciala, oppure metti i dettagli in una nota (crea_nota con taskId)`,
    );
  }
  return html;
}

const PRIVATO_DESCRIZIONE =
  "true = task privato dell'utente (lo vede solo lui; senza workspaceId finisce sulla sua board " +
  "personale), false = pubblico. Omettilo se l'utente non ne parla.";

const creaTaskInput = z.object({
  title: z.string().min(1).max(300).describe("Titolo del task"),
  description: z.string().max(5000).optional().describe(DESCRIZIONE_DESCRIZIONE),
  type: z.nativeEnum(TaskType).optional().describe(TIPO_DESCRIZIONE),
  clientId: z.string().min(1).optional().describe("Cliente collegato (id da `cerca`)"),
  projectId: z.string().min(1).optional(),
  workspaceId: z.string().min(1).optional().describe(WORKSPACE_DESCRIZIONE),
  assignedToId: z.string().min(1).optional().describe(ASSEGNATARIO_DESCRIZIONE),
  priority: z.nativeEnum(TaskPriority).optional(),
  privato: z
    .boolean()
    .optional()
    .describe(PRIVATO_DESCRIZIONE),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Scadenza in formato YYYY-MM-DD"),
});

const creaTaskTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_task",
    description:
      "Crea un task (pubblico, o privato con privato=true). Usalo SOLO quando l'utente chiede esplicitamente di creare " +
      "un task; riporta poi nel testo il codice del task creato. La scadenza è opzionale. " +
      "Imposta il tipo (bug, feature, analysis, idea) quando la richiesta lo lascia capire; " +
      "altrimenti resta task. Se indica una board/kanban, risolvila prima con lista_workspace e passa " +
      "workspaceId: senza, il task nasce fuori dalle board e non compare sulla kanban.",
    inputSchema: creaTaskInput,
    kind: "write",
    execute: async (input) => {
      const { privato, ...q } = creaTaskInput.parse(input);
      // Stessa regola del planner: un privato senza board va sulla board personale.
      const workspaceId =
        q.workspaceId ?? (privato ? ((await ensurePersonalWorkspaceId(actor)) ?? undefined) : undefined);
      const t = await createTask(actor, {
        ...q,
        workspaceId,
        isPrivate: privato,
        description: descrizioneHtml(q.description),
        assignedToId: risolviAssegnatario(actor, q.assignedToId),
      });
      // Il task come è stato salvato, coi nomi: ciò che l'agente dichiara dopo
      // la scrittura (priorità, scadenza, a chi, per chi) viene dal database.
      const [creato] = await proiettaTask(actor, [t]);
      return { creato };
    },
  });

const aggiornaTaskInput = z.object({
  taskId: z.string().min(1).describe("Id o codice del task (es. HUB-12)"),
  title: z.string().min(1).max(300).optional(),
  description: z
    .string()
    .max(5000)
    .optional()
    .describe(`${DESCRIZIONE_DESCRIZIONE} SOSTITUISCE la descrizione intera: leggila prima con leggi_task.`),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  type: z.nativeEnum(TaskType).optional().describe(TIPO_DESCRIZIONE),
  assignedToId: z.string().min(1).optional().describe(ASSEGNATARIO_DESCRIZIONE),
  clientId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe("Cliente collegato (id da `cerca`); null lo scollega"),
  projectId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      "Progetto collegato (id da `cerca`); null lo scollega. Deve appartenere al cliente del task: " +
        "spostando un task su un progetto di un altro cliente passa anche clientId.",
    ),
  workspaceId: z.string().min(1).optional().describe(WORKSPACE_DESCRIZIONE),
  privato: z
    .boolean()
    .optional()
    .describe(PRIVATO_DESCRIZIONE),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Nuova scadenza YYYY-MM-DD"),
});

const aggiornaTaskTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_task",
    description:
      "Aggiorna un task esistente (titolo, descrizione, stato, priorità, tipo, assegnatario, " +
      "cliente, progetto, scadenza, privato/pubblico). Passa " +
      "SOLO i campi da cambiare. Lo spostamento di colonna sulla board segue lo stato. " +
      "Riporta nel testo cosa hai cambiato.",
    inputSchema: aggiornaTaskInput,
    kind: "write",
    execute: async (input) => {
      const { taskId, privato, ...campi } = aggiornaTaskInput.parse(input);
      // getTask accetta anche il codice (HUB-12) e risolve all'id vero.
      const esistente = await getTask(actor, taskId);
      const t = await updateTask(actor, esistente.id, {
        ...campi,
        isPrivate: privato,
        description: descrizioneHtml(campi.description),
        assignedToId: risolviAssegnatario(actor, campi.assignedToId),
      });
      const [aggiornato] = await proiettaTask(actor, [t]);
      return { aggiornato };
    },
  });

const registraOreInput = z.object({
  taskId: z.string().min(1).describe("Codice del task (es. TASK-96) o id"),
  minutes: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .describe("Durata in minuti (ore × 60: 1h30 = 90)"),
  note: z.string().max(500).optional().describe("Cosa è stato fatto"),
  workedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Giorno del lavoro YYYY-MM-DD (default oggi)"),
});

const registraOreTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "registra_ore",
    kind: "write",
    description:
      "Registra tempo lavorato su un task (dal codice, es. TASK-96): durata in minuti, nota e " +
      "giorno facoltativi. Le ore spese del task e del progetto si aggiornano da sole. " +
      "Per leggere le ore già registrate usa leggi_task.",
    inputSchema: registraOreInput,
    execute: async (input) => {
      const { taskId, ...voce } = registraOreInput.parse(input);
      // addTimeEntry vuole l'id vero: getTask risolve il codice e applica la privacy.
      const t = await getTask(actor, taskId);
      await addTimeEntry(actor, { taskId: t.id, ...voce });
      return { registrato: { codice: t.code, minuti: voce.minutes } };
    },
  });

const creaNotaInput = z.object({
  kind: kindNotaInput,
  title: z.string().min(1).max(300).optional().describe("Titolo della nota"),
  content: z
    .string()
    .min(1)
    .max(20000)
    .describe("Contenuto in markdown (titoli, elenchi, link, tabelle), salvato come lo scriverebbe l'editor"),
  folderId: z
    .string()
    .min(1)
    .optional()
    .describe("Cartella della stessa sezione (id da lista_cartelle_note); non insieme a clientId"),
  clientId: z.string().min(1).optional().describe("Cliente collegato (id da `cerca`)"),
  projectId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
});

const creaNotaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_nota",
    description:
      "Crea una nota di testo, opzionalmente collegata a cliente/progetto/task o in una " +
      "cartella. Con kind=KNOWLEDGE crea una voce della Knowledge Base. Usala per salvare " +
      "riassunti, decisioni o documentazione SOLO quando l'utente lo chiede.",
    inputSchema: creaNotaInput,
    kind: "write",
    execute: async (input) => {
      const q = creaNotaInput.parse(input);
      // Markdown → HTML dell'editor, come per le descrizioni dei task (TASK-95):
      // senza, la nota finisce in un unico paragrafo coi simboli a vista.
      const n = await createNote(actor, { ...q, content: markdownToHtml(q.content) });
      return { creata: { id: n.id, titolo: n.title } };
    },
  });

const commentoInput = z.object({
  entityType: z
    .enum(["client", "project", "task"])
    .describe("A cosa si commenta: client, project o task"),
  entityId: z
    .string()
    .min(1)
    .describe("Id dell'entità; per i task va bene anche il codice (es. HUB-12)"),
  body: z.string().min(1).max(10000).describe("Testo del commento"),
});

const commentoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiungi_commento",
    description:
      "Aggiunge un commento a un cliente, progetto o task. Il commento risulta scritto " +
      "dall'utente corrente: usalo SOLO su sua richiesta esplicita.",
    inputSchema: commentoInput,
    kind: "write",
    execute: async (input) => {
      const q = commentoInput.parse(input);
      const entityId = await risolviEntityId(actor, q.entityType, q.entityId);
      const c = await createComment(actor, { ...q, entityId });
      return { commento: { id: c.id } };
    },
  });

/* ── Note: modifica ── */

const aggiornaNotaInput = z.object({
  noteId: z.string().min(1).describe("Id della nota (da lista_note o cerca)"),
  title: z.string().min(1).max(300).optional().describe("Nuovo titolo"),
  content: z
    .string()
    .min(1)
    .max(20000)
    .optional()
    .describe("Nuovo contenuto in markdown (sostituisce quello attuale)"),
});

const aggiornaNotaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_nota",
    kind: "write",
    description:
      "Modifica una nota esistente (titolo e/o contenuto) mantenendone identità, collegamenti " +
      "e visibilità. Il contenuto passato SOSTITUISCE quello attuale: per riorganizzare, leggi " +
      "prima la nota e riscrivila intera. Solo l'autore o chi è autorizzato può modificarla. " +
      "Delle note canvas (disegni) e dei fogli si può cambiare solo il titolo.",
    inputSchema: aggiornaNotaInput,
    execute: async (input) => {
      const { noteId, ...campi } = aggiornaNotaInput.parse(input);
      // Il contenuto che arriva da qui è testo libero: su una nota canvas o
      // foglio sostituirebbe il suo JSON e la renderebbe illeggibile.
      // Il blocco sta nel tool e non in updateNote, da cui passano anche i
      // salvataggi legittimi del contenuto.
      if (campi.content !== undefined) {
        const nota = await getNote(actor, noteId);
        if (nota.type !== "TEXT") {
          throw new ValidationError(
            "Il contenuto di una nota canvas o foglio non è modificabile da qui: si può cambiare solo il titolo",
          );
        }
      }
      const n = await updateNote(actor, noteId, {
        ...campi,
        content: campi.content === undefined ? undefined : markdownToHtml(campi.content),
      });
      return { aggiornata: { id: n.id, titolo: n.title } };
    },
  });

/* ── Clienti: creazione, modifica (stato incluso), eliminazione ── */

const creaClienteInput = z.object({
  name: z.string().min(1).max(200).describe("Nome o ragione sociale"),
  type: z.nativeEnum(ClientType).optional().describe("company (default) o person"),
  primaryEmail: z.string().email().optional(),
  phone: z.string().optional(),
  city: z.string().optional(),
  vatNumber: z.string().optional().describe("Partita IVA"),
  notes: z.string().optional(),
});

const creaClienteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_cliente",
    kind: "write",
    description:
      "Crea un nuovo cliente (azienda o persona). Prima di crearlo usa `cerca` per verificare " +
      "che non esista già: i duplicati sono peggio di un cliente mancante.",
    inputSchema: creaClienteInput,
    execute: async (input) => {
      const q = creaClienteInput.parse(input);
      const c = await createClient(actor, q);
      return { creato: { id: c.id, nome: c.name, stato: c.status } };
    },
  });

const aggiornaClienteInput = z
  .object({
    clientId: z.string().min(1).describe("Id del cliente (da `cerca`)"),
    name: z.string().min(1).max(200).optional(),
    primaryEmail: z.string().email().optional(),
    phone: z.string().optional(),
    city: z.string().optional(),
    vatNumber: z.string().optional(),
    notes: z.string().optional(),
    status: z
      .nativeEnum(ClientStatus)
      .optional()
      .describe("Nuovo stato (active, inactive, lost, archived): registra il cambio in timeline"),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined && v !== d.clientId), {
    message: "Passa almeno un campo da aggiornare oltre a clientId",
  });

const aggiornaClienteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_cliente",
    kind: "write",
    description:
      "Aggiorna l'anagrafica di un cliente e/o il suo stato. Passa SOLO i campi da cambiare. " +
      "Il cambio di stato (es. archiviazione) passa dal flusso dedicato e finisce in timeline.",
    inputSchema: aggiornaClienteInput,
    execute: async (input) => {
      const { clientId, status, ...campi } = aggiornaClienteInput.parse(input);
      // Lo stato ha il suo flusso (timeline + audit): mai infilarlo nell'update.
      if (Object.keys(campi).length > 0) await updateClient(actor, clientId, campi);
      if (status) await changeClientStatus(actor, clientId, { status });
      const c = await getClient(actor, clientId);
      return { aggiornato: { id: c.id, nome: c.name, stato: c.status } };
    },
  });

/* ── Contatti del cliente (persone di riferimento): gli id arrivano da
      scheda_cliente. Il service verifica che il contatto sia del cliente. ── */

const campiContatto = {
  firstName: z.string().min(1).max(120).describe("Nome"),
  lastName: z.string().max(200).optional().describe("Cognome"),
  role: z.string().max(200).optional().describe("Ruolo in azienda (es. CTO, amministrazione)"),
  email: z.string().email().optional(),
  phone: z.string().max(200).optional(),
  isPrimary: z
    .boolean()
    .optional()
    .describe("Contatto principale del cliente: toglie il flag agli altri"),
  notes: z.string().max(2000).optional(),
};

const creaContattoInput = z.object({
  clientId: z.string().min(1).describe("Id del cliente (da `cerca`)"),
  ...campiContatto,
});

const creaContattoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_contatto",
    kind: "write",
    description:
      "Aggiunge una persona di contatto a un cliente (nome, ruolo, email, telefono). Prima " +
      "guarda i contatti già presenti con scheda_cliente per non duplicarli.",
    inputSchema: creaContattoInput,
    execute: async (input) => {
      const q = creaContattoInput.parse(input);
      const c = await addContact(actor, q);
      return { creato: { id: c.id, nome: [c.firstName, c.lastName].filter(Boolean).join(" ") } };
    },
  });

const aggiornaContattoInput = z
  .object({
    clientId: z.string().min(1).describe("Id del cliente (da `cerca`)"),
    contactId: z.string().min(1).describe("Id del contatto (da scheda_cliente)"),
    ...campiContatto,
    firstName: campiContatto.firstName.optional(),
  })
  .refine(
    (d) =>
      Object.entries(d).some(([k, v]) => v !== undefined && k !== "clientId" && k !== "contactId"),
    { message: "Passa almeno un campo da aggiornare oltre a clientId e contactId" },
  );

const aggiornaContattoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_contatto",
    kind: "write",
    description:
      "Aggiorna una persona di contatto di un cliente (es. nuova email, ruolo, o renderla il " +
      "contatto principale). Passa SOLO i campi da cambiare; l'id del contatto viene da " +
      "scheda_cliente.",
    inputSchema: aggiornaContattoInput,
    execute: async (input) => {
      const { clientId, contactId, ...campi } = aggiornaContattoInput.parse(input);
      const c = await updateContact(actor, contactId, clientId, campi);
      return { aggiornato: { id: c.id, nome: [c.firstName, c.lastName].filter(Boolean).join(" ") } };
    },
  });

/* ── Progetti: CRUD completo (l'eliminazione è l'archiviazione soft) ── */

const listaProgettiInput = z.object({
  clientId: z.string().min(1).optional().describe("Solo i progetti di questo cliente"),
  status: z.nativeEnum(ProjectStatus).optional(),
  search: z.string().optional().describe("Ricerca nel nome"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaProgettiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_progetti",
    kind: "read",
    description:
      "Elenca i progetti con filtri (cliente, stato, testo). Per il quadro di UN cliente " +
      "preferisci scheda_cliente, che include già i suoi progetti.",
    inputSchema: listaProgettiInput,
    execute: async (input) => {
      const q = listaProgettiInput.parse(input);
      const result = await listProjects(actor, {
        clientId: q.clientId,
        status: q.status,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      const nomi = await nomiPerTask(actor);
      return {
        totale: result.total,
        progetti: result.items.map((pr) => ({
          id: pr.id,
          nome: pr.name,
          stato: pr.status,
          cliente: nomi.cliente.get(pr.clientId) ?? null,
          inizio: giorno(pr.startDate),
          fine: giorno(pr.endDate),
          stimaOre: pr.estimatedHours,
          oreSpese: pr.actualHours,
          oreFatturate: pr.billedHours,
          // Mai negative: si può fatturare a forfait più del lavorato.
          oreDaFatturare: Math.max(0, Math.round((pr.actualHours - pr.billedHours) * 100) / 100),
        })),
      };
    },
  });

const creaProgettoInput = z.object({
  clientId: z.string().min(1).describe("Cliente del progetto (id da `cerca`)"),
  name: z.string().min(1).max(200).describe("Nome del progetto"),
  description: z.string().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inizio YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Fine YYYY-MM-DD"),
  budgetAmount: z.coerce.number().positive().optional().describe("Budget in EUR"),
});

const creaProgettoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_progetto",
    kind: "write",
    description:
      "Crea un progetto per un cliente (nasce in stato draft). Usalo SOLO quando l'utente " +
      "chiede esplicitamente di creare un progetto. Serve l'id del cliente: se hai solo il " +
      "nome, prima `cerca`.",
    inputSchema: creaProgettoInput,
    execute: async (input) => {
      const q = creaProgettoInput.parse(input);
      const pr = await createProject(actor, q);
      return { creato: { id: pr.id, nome: pr.name, stato: pr.status } };
    },
  });

const aggiornaProgettoInput = z.object({
  projectId: z.string().min(1).describe("Id del progetto (da lista_progetti o cerca)"),
  name: z.string().min(1).max(200).optional(),
  description: z.string().optional(),
  status: z.nativeEnum(ProjectStatus).optional().describe("draft, active, paused, completed, cancelled, archived"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  budgetAmount: z.coerce.number().positive().optional(),
  // Senza coerce: un null diventerebbe 0 e azzererebbe il contatore in silenzio.
  billedHours: z
    .number()
    .min(0)
    .optional()
    .describe("Ore già fatturate: il TOTALE, non un incremento (leggi prima lista_progetti)"),
});

const aggiornaProgettoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_progetto",
    kind: "write",
    description:
      "Aggiorna un progetto (nome, stato, date, budget, ore fatturate). Passa SOLO i campi da cambiare.",
    inputSchema: aggiornaProgettoInput,
    execute: async (input) => {
      const { projectId, ...campi } = aggiornaProgettoInput.parse(input);
      const pr = await updateProject(actor, projectId, campi);
      return { aggiornato: { id: pr.id, nome: pr.name, stato: pr.status } };
    },
  });

/* ── Incassi (pagamenti): CRUD. La lettura richiede 'manage' sul modulo
      payments (come nella UI): il registro non offre questi tool a chi non
      vede i dati economici. ── */

const listaIncassiInput = z.object({
  clientId: z.string().min(1).optional().describe("Solo gli incassi di questo cliente"),
  invoiceId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo gli incassi collegati a questa fattura (id da lista_fatture)"),
  status: z.nativeEnum(PaymentStatus).optional().describe("expected, received, partial, failed, cancelled"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaIncassiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_incassi",
    kind: "read",
    description:
      "Elenca gli incassi (pagamenti ricevuti o attesi) con importo, stato, metodo e date, " +
      "dal più recente. Filtri per cliente, fattura e stato: usa invoiceId per sapere se una " +
      "fattura è stata pagata.",
    inputSchema: listaIncassiInput,
    execute: async (input) => {
      const q = listaIncassiInput.parse(input);
      const result = await listPayments(actor, {
        clientId: q.clientId,
        invoiceId: q.invoiceId,
        status: q.status,
        page: 1,
        pageSize: q.limit,
      });
      const nomi = await nomiPerTask(actor);
      return {
        totale: result.total,
        incassi: result.items.map((pg) => ({
          id: pg.id,
          importo: pg.amount,
          valuta: pg.currency,
          stato: pg.status,
          metodo: pg.method,
          incassato: giorno(pg.paymentDate),
          previsto: giorno(pg.expectedDate),
          cliente: nomi.cliente.get(pg.clientId) ?? null,
        })),
      };
    },
  });

const creaIncassoInput = z.object({
  clientId: z.string().min(1).describe("Cliente che paga (id da `cerca`)"),
  amount: z.coerce.number().positive().describe("Importo in EUR"),
  method: z.nativeEnum(PaymentMethod).optional().describe("bank_transfer (default), cash, card, paypal, stripe, other"),
  status: z.nativeEnum(PaymentStatus).optional().describe("expected (default) o received se già incassato"),
  invoiceId: z
    .string()
    .min(1)
    .optional()
    .describe("Fattura collegata (id da lista_fatture): usala quando l'incasso paga una fattura specifica"),
  projectId: z.string().min(1).optional().describe("Progetto collegato (id da lista_progetti)"),
  toAccountId: z
    .string()
    .min(1)
    .optional()
    .describe("Conto da accreditare se received (id da saldo_conti); senza, vale il conto predefinito"),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Data attesa YYYY-MM-DD"),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Data incasso effettivo"),
  notes: z.string().optional(),
});

const creaIncassoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_incasso",
    kind: "write",
    description:
      "Registra un incasso (pagamento) di un cliente: atteso (expected) o già ricevuto " +
      "(received). Collega la fattura con invoiceId quando l'incasso la paga. Un incasso " +
      "received genera il movimento sul conto (toAccountId o conto predefinito): i saldi si " +
      "aggiornano da soli, non toccarli.",
    inputSchema: creaIncassoInput,
    execute: async (input) => {
      const q = creaIncassoInput.parse(input);
      const pg = await createPayment(actor, q);
      return { creato: { id: pg.id, importo: pg.amount, stato: pg.status } };
    },
  });

const aggiornaIncassoInput = z.object({
  paymentId: z.string().min(1).describe("Id dell'incasso (da lista_incassi)"),
  amount: z.coerce.number().positive().optional(),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().optional(),
  status: z
    .nativeEnum(PaymentStatus)
    .optional()
    .describe("Nuovo stato: il passaggio a received genera il movimento sul conto"),
  toAccountId: z
    .string()
    .min(1)
    .optional()
    .describe("Conto da accreditare col passaggio a received (id da saldo_conti)"),
});

const aggiornaIncassoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_incasso",
    kind: "write",
    description:
      "Aggiorna un incasso (importo, data attesa, note) e/o il suo stato. Il cambio stato " +
      "passa dal flusso dedicato: received genera il movimento, cancelled lo storna.",
    inputSchema: aggiornaIncassoInput,
    execute: async (input) => {
      const { paymentId, status, toAccountId, ...campi } = aggiornaIncassoInput.parse(input);
      // Il cambio di stato muove denaro (movimenti/audit): flusso separato.
      if (Object.keys(campi).length > 0) await updatePayment(actor, paymentId, campi);
      const pg = status
        ? await changePaymentStatus(actor, paymentId, { status, toAccountId })
        : null;
      return { aggiornato: { id: paymentId, ...(pg ? { stato: pg.status } : {}) } };
    },
  });

/* ── Spese: CRUD (stessa regola: servono i permessi del modulo expenses) ── */

const listaSpeseInput = z.object({
  status: z.nativeEnum(ExpenseStatus).optional().describe("draft o paid"),
  search: z.string().optional().describe("Ricerca nella descrizione/fornitore"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaSpeseTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_spese",
    kind: "read",
    description:
      "Elenca le spese aziendali (descrizione, importo, stato draft/paid, data, fornitore), " +
      "dalla più recente.",
    inputSchema: listaSpeseInput,
    execute: async (input) => {
      const q = listaSpeseInput.parse(input);
      const result = await listExpenses(actor, {
        status: q.status,
        search: q.search,
        page: 1,
        pageSize: q.limit,
      });
      return {
        totale: result.total,
        spese: result.items.map((sp) => ({
          id: sp.id,
          descrizione: sp.description,
          importo: sp.amount,
          valuta: sp.currency,
          stato: sp.status,
          data: giorno(sp.expenseDate),
          fornitore: sp.supplierName,
        })),
      };
    },
  });

const creaSpesaInput = z.object({
  description: z.string().min(1).max(300).describe("Descrizione della spesa"),
  amount: z.coerce.number().positive().describe("Importo in EUR"),
  status: z.nativeEnum(ExpenseStatus).optional().describe("draft (default) o paid se già pagata"),
  paidFromAccountId: z
    .string()
    .min(1)
    .optional()
    .describe("Conto da cui è uscito il denaro, obbligatorio se status=paid (id da saldo_conti)"),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Data YYYY-MM-DD"),
  supplierName: z.string().optional().describe("Fornitore"),
  notes: z.string().optional(),
});

const creaSpesaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_spesa",
    kind: "write",
    description:
      "Registra una spesa aziendale: bozza (draft) o già pagata (paid). Una spesa paid " +
      "genera il movimento in uscita sul conto e richiede paidFromAccountId (id da " +
      "saldo_conti): senza conto non può partire. I saldi si aggiornano da soli.",
    inputSchema: creaSpesaInput,
    execute: async (input) => {
      const q = creaSpesaInput.parse(input);
      const sp = await createExpense(actor, q);
      return { creata: { id: sp.id, descrizione: sp.description, stato: sp.status } };
    },
  });

const aggiornaSpesaInput = z.object({
  expenseId: z.string().min(1).describe("Id della spesa (da lista_spese)"),
  description: z.string().min(1).max(300).optional(),
  amount: z.coerce.number().positive().optional(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  supplierName: z.string().optional(),
  notes: z.string().optional(),
  status: z
    .nativeEnum(ExpenseStatus)
    .optional()
    .describe("Nuovo stato: il passaggio a paid genera il movimento in uscita"),
  paidFromAccountId: z
    .string()
    .min(1)
    .optional()
    .describe("Conto da cui esce il denaro col passaggio a paid (id da saldo_conti)"),
});

const aggiornaSpesaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_spesa",
    kind: "write",
    description:
      "Aggiorna una spesa (descrizione, importo, data, fornitore) e/o il suo stato. Il cambio " +
      "stato passa dal flusso dedicato: paid genera il movimento (serve paidFromAccountId o un " +
      "conto già impostato), il ritorno a draft lo storna.",
    inputSchema: aggiornaSpesaInput,
    execute: async (input) => {
      const { expenseId, status, paidFromAccountId, ...campi } = aggiornaSpesaInput.parse(input);
      // Il cambio di stato muove denaro: mai infilarlo nell'update generico.
      if (Object.keys(campi).length > 0) await updateExpense(actor, expenseId, campi);
      const sp = status
        ? await changeExpenseStatus(actor, expenseId, { status, paidFromAccountId })
        : null;
      return { aggiornata: { id: expenseId, ...(sp ? { stato: sp.status } : {}) } };
    },
  });

/* ── Incassi ricorrenti e costi fissi (spese ricorrenti): CRUD gemelli ── */

const listaIncassiRicorrentiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_incassi_ricorrenti",
    kind: "read",
    description:
      "Elenca gli incassi ricorrenti (abbonamenti, canoni attivi): nome, importo, frequenza, " +
      "periodo di validità e se sono attivi. Nessun filtro: i più recenti, massimo 50.",
    inputSchema: z.object({}),
    execute: async () => {
      const result = await listRecurringIncomes(actor, { page: 1, pageSize: 50 });
      return {
        totale: result.total,
        incassiRicorrenti: result.items.map((r) => ({
          id: r.id,
          nome: r.name,
          importo: r.amount,
          valuta: r.currency,
          frequenza: r.frequency,
          attivo: r.isActive,
          inizio: giorno(r.startDate),
          fine: giorno(r.endDate),
        })),
      };
    },
  });

const ricorrenteInputBase = {
  name: z.string().min(1).max(200).describe("Nome"),
  amount: z.coerce.number().positive().describe("Importo in EUR"),
  frequency: z.nativeEnum(FixedCostFrequency).describe("monthly, quarterly, semiannual, annual"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inizio YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Fine YYYY-MM-DD"),
  notes: z.string().optional(),
};

const creaIncassoRicorrenteInput = z.object(ricorrenteInputBase);

const creaIncassoRicorrenteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_incasso_ricorrente",
    kind: "write",
    description:
      "Crea un incasso ricorrente (canone/abbonamento attivo che incassiamo). Usalo SOLO " +
      "quando l'utente chiede esplicitamente di registrarlo.",
    inputSchema: creaIncassoRicorrenteInput,
    execute: async (input) => {
      const q = creaIncassoRicorrenteInput.parse(input);
      const r = await createRecurringIncome(actor, q);
      return { creato: { id: r.id, nome: r.name, importo: r.amount, frequenza: r.frequency } };
    },
  });

const aggiornaRicorrenteCampi = {
  name: z.string().min(1).max(200).optional(),
  amount: z.coerce.number().positive().optional(),
  frequency: z.nativeEnum(FixedCostFrequency).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  isActive: z.coerce.boolean().optional().describe("false per sospenderlo senza eliminarlo"),
  notes: z.string().optional(),
};

const aggiornaIncassoRicorrenteInput = z.object({
  recurringIncomeId: z.string().min(1).describe("Id (da lista_incassi_ricorrenti)"),
  ...aggiornaRicorrenteCampi,
});

const aggiornaIncassoRicorrenteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_incasso_ricorrente",
    kind: "write",
    description:
      "Aggiorna un incasso ricorrente (importo, frequenza, periodo, attivo/sospeso). Passa " +
      "SOLO i campi da cambiare.",
    inputSchema: aggiornaIncassoRicorrenteInput,
    execute: async (input) => {
      const { recurringIncomeId, ...campi } = aggiornaIncassoRicorrenteInput.parse(input);
      const r = await updateRecurringIncome(actor, recurringIncomeId, campi);
      return { aggiornato: { id: r.id, nome: r.name, attivo: r.isActive } };
    },
  });

const listaCostiFissiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_costi_fissi",
    kind: "read",
    description:
      "Elenca i costi fissi (spese ricorrenti: affitti, licenze, canoni passivi): nome, " +
      "importo, frequenza, periodo e se sono attivi. Nessun filtro: i più recenti, massimo 50.",
    inputSchema: z.object({}),
    execute: async () => {
      const result = await listFixedCosts(actor, { page: 1, pageSize: 50 });
      return {
        totale: result.total,
        costiFissi: result.items.map((c) => ({
          id: c.id,
          nome: c.name,
          importo: c.amount,
          valuta: c.currency,
          frequenza: c.frequency,
          attivo: c.isActive,
          fornitore: c.supplierName,
          inizio: giorno(c.startDate),
          fine: giorno(c.endDate),
        })),
      };
    },
  });

const creaCostoFissoInput = z.object({
  ...ricorrenteInputBase,
  supplierName: z.string().optional().describe("Fornitore"),
});

const creaCostoFissoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_costo_fisso",
    kind: "write",
    description:
      "Crea un costo fisso (spesa ricorrente: affitto, licenza, canone passivo). Usalo SOLO " +
      "quando l'utente chiede esplicitamente di registrarlo.",
    inputSchema: creaCostoFissoInput,
    execute: async (input) => {
      const q = creaCostoFissoInput.parse(input);
      const c = await createFixedCost(actor, q);
      return { creato: { id: c.id, nome: c.name, importo: c.amount, frequenza: c.frequency } };
    },
  });

const aggiornaCostoFissoInput = z.object({
  fixedCostId: z.string().min(1).describe("Id (da lista_costi_fissi)"),
  ...aggiornaRicorrenteCampi,
  supplierName: z.string().optional(),
});

const aggiornaCostoFissoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_costo_fisso",
    kind: "write",
    description:
      "Aggiorna un costo fisso (importo, frequenza, periodo, fornitore, attivo/sospeso). " +
      "Passa SOLO i campi da cambiare.",
    inputSchema: aggiornaCostoFissoInput,
    execute: async (input) => {
      const { fixedCostId, ...campi } = aggiornaCostoFissoInput.parse(input);
      const c = await updateFixedCost(actor, fixedCostId, campi);
      return { aggiornato: { id: c.id, nome: c.name, attivo: c.isActive } };
    },
  });

/* ── Audit log: SOLA lettura per natura (registro append-only: niente
      creazione, modifica o cancellazione, da parte di nessuno). ── */

const listaAuditInput = z.object({
  entityType: z
    .enum(AUDIT_ENTITY_TYPES as [string, ...string[]])
    .optional()
    .describe("Filtra per entità (es. Invoice, MoneyAccount, Client)"),
  search: z.string().optional().describe("Ricerca libera (azione, entità, autore)"),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Da YYYY-MM-DD"),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("A YYYY-MM-DD"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaAuditTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_audit",
    kind: "read",
    description:
      "Consulta l'audit log (chi ha fatto cosa e quando: operazioni su soldi, fatture, " +
      "clienti, stati…). È un registro append-only: si legge soltanto, non esiste modifica " +
      "o cancellazione. Filtri per entità, testo e intervallo di date.",
    inputSchema: listaAuditInput,
    execute: async (input) => {
      const q = listaAuditInput.parse(input);
      const result = await listAuditLogs(actor, {
        entityType: q.entityType,
        search: q.search,
        from: q.from,
        to: q.to,
        page: 1,
        pageSize: q.limit,
      });
      return {
        totale: result.total,
        eventi: result.items.map((ev) => ({
          quando: giornoOra(ev.createdAt),
          autore: ev.userName,
          azione: ev.action,
          entita: ev.entityType,
          entityId: ev.entityId,
        })),
      };
    },
  });

/**
 * Tool disponibili per questo utente. Doppio cancello, per gruppo:
 *  - il gate di scrittura del connettore MCP (`opts.canWrite`) decide se arrivano i `write`;
 *  - i permessi del modulo SORGENTE decidono quali gruppi di tool vengono
 *    OFFERTI (i moduli economici richiedono `manage` anche in lettura, come
 *    nella UI). I service rifanno comunque i loro controlli: un tool che
 *    risponderebbe solo "permesso negato" non viene nemmeno mostrato.
 * Niente cancellazioni (salvo le bozze di preventivo): da un client esterno restano un gesto umano.
 * L'audit è append-only: esiste solo la lettura, per chiunque.
 */
export function buildAgentTools(
  actor: AuthUser,
  // Gate dei tool di scrittura: quello del connettore MCP (chiave `mcp`).
  opts: { canWrite: boolean },
): AgentToolDef[] {
  // `cerca` è trasversale: filtra da sé i facet non accessibili.
  const tools: AgentToolDef[] = [cercaTool(actor)];
  if (canReadTasks(actor)) {
    tools.push(quadroTaskTool(actor), listaTaskTool(actor), leggiTaskTool(actor));
  }
  if (canReadClients(actor)) tools.push(schedaClienteTool(actor));
  if (canReadClients(actor) && canAccessCommunications(actor)) {
    tools.push(ricontattareTool(actor));
  }
  if (canCreateNotes(actor)) tools.push(listaNoteTool(actor), listaCartelleNoteTool(actor));
  if (canAccessCommunications(actor)) {
    tools.push(listaComunicazioniTool(actor), leggiComunicazioneTool(actor));
  }
  if (canReadProjects(actor)) tools.push(listaProgettiTool(actor));
  // Il gate combacia con quello di listEmailHistory: chi non lo passa vedrebbe
  // solo errori, quindi il tool non gli viene nemmeno offerto.
  if (canManageEmailAccounts(actor)) tools.push(listaEmailTool(actor));
  if (canManagePayments(actor)) tools.push(listaIncassiTool(actor));
  if (canManageExpenses(actor)) tools.push(listaSpeseTool(actor));
  if (canManageRecurringIncomes(actor)) tools.push(listaIncassiRicorrentiTool(actor));
  if (canManageFixedCosts(actor)) tools.push(listaCostiFissiTool(actor));
  if (canReadAudit(actor)) tools.push(listaAuditTool(actor));

  const { canWrite } = opts;
  // Gruppi per dominio (file agent.tools.<gruppo>.ts): ognuno si auto-gata
  // sui permessi del modulo sorgente e, per le scritture, su canWrite.
  tools.push(...buildCalendarioTools(actor, canWrite));
  tools.push(...buildAttivitaTools(actor, canWrite));
  tools.push(...buildProposteTools(actor, canWrite));
  tools.push(...buildLeadTools(actor, canWrite));
  tools.push(...buildPreventiviTools(actor, canWrite));
  tools.push(...buildFattureTools(actor, canWrite));
  tools.push(...buildSoldiTools(actor));
  tools.push(...buildFinanzaPersonaleTools(actor));
  tools.push(...buildVisioneTools(actor));
  tools.push(...buildLettureTools(actor));

  if (!canWrite) return tools;

  // Anche le scritture di base seguono il modulo: con task o note spenti
  // (o senza permesso) il tool risponderebbe solo "permesso negato".
  if (canManageTasks(actor)) tools.push(creaTaskTool(actor), aggiornaTaskTool(actor));
  // Stesso permesso della UI (addTimeEntry): chi legge i task registra il proprio tempo.
  if (canReadTasks(actor)) tools.push(registraOreTool(actor));
  if (canCreateNotes(actor)) tools.push(creaNotaTool(actor), aggiornaNotaTool(actor));
  tools.push(commentoTool(actor));
  if (canManageClients(actor)) {
    tools.push(creaClienteTool(actor), aggiornaClienteTool(actor));
    tools.push(creaContattoTool(actor), aggiornaContattoTool(actor));
  }
  if (canManageProjects(actor)) {
    tools.push(creaProgettoTool(actor), aggiornaProgettoTool(actor));
  }
  if (canManagePayments(actor)) {
    tools.push(creaIncassoTool(actor), aggiornaIncassoTool(actor));
  }
  if (canManageExpenses(actor)) {
    tools.push(creaSpesaTool(actor), aggiornaSpesaTool(actor));
  }
  if (canManageRecurringIncomes(actor)) {
    tools.push(
      creaIncassoRicorrenteTool(actor),
      aggiornaIncassoRicorrenteTool(actor),
    );
  }
  if (canManageFixedCosts(actor)) {
    tools.push(creaCostoFissoTool(actor), aggiornaCostoFissoTool(actor));
  }
  return tools;
}
