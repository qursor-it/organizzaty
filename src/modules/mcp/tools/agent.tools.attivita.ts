import { z } from "zod";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, tool } from "./agent.toolkit";
import { oraItaliana } from "./agent.tools.calendario";
import { RECURRENCE_RE, recurrenceLabel } from "@/modules/activities/activity.recurrence";
import {
  createActivity,
  getActivityPage,
  promoteToTask,
  updateActivity,
} from "@/modules/activities/activity.service";
import type { ActivityItem, AgendaEvent } from "@/modules/activities/activity.types";

/**
 * Gruppo ATTIVITÀ del registro tool (agente in-app e, tramite allowlist,
 * connettore MCP). Le attività sono la lista personale stile Todoist
 * dell'utente: nessun modulo da cui dipendere, ogni attore vede solo le sue
 * (lo garantisce il service, che filtra per proprietario). Adattatori sottili
 * sopra activity.service: validazione, collegamenti e ricorrenze restano lì.
 *
 * Orari in ora italiana, come nel gruppo calendario.
 */

const PRIORITA = { p1: "urgent", p2: "high", p3: "medium", p4: "low" } as const;
const PRIORITA_INVERSA = { urgent: "p1", high: "p2", medium: "p3", low: "p4" } as const;

const VISTE = {
  oggi: "today",
  prossimi_7_giorni: "upcoming",
  posta_in_arrivo: "inbox",
  completate: "completed",
} as const;

const GIORNO_RE = /^\d{4}-\d{2}-\d{2}$/;
const ORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PROMEMORIA_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

function riga(a: ActivityItem) {
  return {
    id: a.id,
    titolo: a.title,
    note: a.notes,
    giorno: a.dayKey,
    ora: a.time,
    priorita: PRIORITA_INVERSA[a.priority],
    ricorrenza: a.recurrence ? recurrenceLabel(a.recurrence) : null,
    promemoria: oraItaliana(a.reminderAt),
    completata: a.completedAt !== null,
    task: a.task ? { codice: a.task.code, titolo: a.task.title, stato: a.task.status } : null,
    cliente: a.clientName,
    lead: a.leadName,
    progetto: a.projectName,
  };
}

function rigaEvento(e: AgendaEvent) {
  return {
    id: e.id,
    titolo: e.title,
    inizio: oraItaliana(e.startAt),
    fine: oraItaliana(e.endAt),
    tuttoIlGiorno: e.allDay,
    // null = l'ho creato io senza essere tra i partecipanti.
    miaRisposta: e.myStatus,
  };
}

/* ── Lettura ── */

const listaInput = z.object({
  vista: z
    .enum(["oggi", "prossimi_7_giorni", "posta_in_arrivo", "completate"])
    .default("oggi")
    .describe("oggi (con le scadute), prossimi_7_giorni, posta_in_arrivo (senza data) o completate"),
});

const listaAttivitaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_attivita",
    kind: "read",
    description:
      "Le attività personali dell'utente (la sua lista di cose da fare, sezione Attività): " +
      "per oggi e per i prossimi 7 giorni insieme agli eventi del calendario a cui partecipa, " +
      "raggruppate per giorno. Le attività sono private: ognuno vede solo le sue. Usalo per " +
      "'cosa devo fare oggi?', 'cosa ho questa settimana?'. Per il lavoro del team usa lista_task.",
    inputSchema: listaInput,
    execute: async (input) => {
      const { vista } = listaInput.parse(input);
      const page = await getActivityPage(actor, VISTE[vista]);
      return {
        oggi: page.todayKey,
        scadute: page.overdue.map(riga),
        giorni: page.days.map((d) => ({
          giorno: d.key,
          attivita: d.activities.map(riga),
          eventi: d.events.map(rigaEvento),
        })),
        attivita: page.items.map(riga),
      };
    },
  });

/* ── Scritture ── */

const campi = {
  note: z.string().max(5000).nullable().optional(),
  giorno: z.string().regex(GIORNO_RE, "Giorno nel formato YYYY-MM-DD").nullable().optional()
    .describe("Scadenza, YYYY-MM-DD; null = senza data (Posta in arrivo)"),
  ora: z.string().regex(ORA_RE, "Ora nel formato HH:mm").nullable().optional()
    .describe("Ora italiana HH:mm; richiede il giorno. Senza = tutto il giorno"),
  priorita: z.enum(["p1", "p2", "p3", "p4"]).optional().describe("p1 urgente … p4 normale (default)"),
  ricorrenza: z.string().regex(RECURRENCE_RE, "Ricorrenza: day:N, week:N, month:N, year:N o weekdays").nullable().optional()
    .describe("Ripetizione: 'day:1' ogni giorno, 'week:2' ogni 2 settimane, 'month:1', 'year:1', 'weekdays' (lun-ven). Richiede il giorno: completandola nasce la successiva"),
  promemoria: z.string().regex(PROMEMORIA_RE, 'Promemoria nel formato "YYYY-MM-DD HH:mm"').nullable().optional()
    .describe("Promemoria in ora italiana, YYYY-MM-DD HH:mm: arriva come notifica in-app"),
  task: z.string().min(1).nullable().optional().describe("Codice del task da collegare (es. HUB-12)"),
  clientId: z.string().min(1).nullable().optional().describe("Cliente collegato (id da `cerca`)"),
  leadId: z.string().min(1).nullable().optional().describe("Lead collegato (id da `cerca`)"),
  projectId: z.string().min(1).nullable().optional().describe("Progetto collegato (id da `cerca`)"),
};

/** Dai nomi dei tool ai campi del service; undefined = non toccare, null = togli. */
function perService(q: Partial<{ [K in keyof typeof campi]: z.infer<(typeof campi)[K]> }> & { titolo?: string }) {
  return {
    title: q.titolo,
    notes: q.note,
    dueDate: q.giorno,
    dueTime: q.ora,
    priority: q.priorita ? PRIORITA[q.priorita] : undefined,
    recurrence: q.ricorrenza,
    reminderAt: q.promemoria === undefined ? undefined : q.promemoria?.replace(" ", "T") ?? null,
    taskRef: q.task,
    clientId: q.clientId,
    leadId: q.leadId,
    projectId: q.projectId,
  };
}

const creaInput = z.object({ titolo: z.string().min(1).max(500), ...campi });

const creaAttivitaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_attivita",
    kind: "write",
    description:
      "Aggiunge un'attività alla lista personale dell'utente (non un task del team: per quello " +
      "c'è crea_task). Senza giorno finisce nella Posta in arrivo. Può ripetersi (ricorrenza), " +
      "avere un promemoria e collegarsi a un task, cliente, lead o progetto.",
    inputSchema: creaInput,
    execute: async (input) => {
      const q = creaInput.parse(input);
      return { creata: riga(await createActivity(actor, perService(q))) };
    },
  });

const aggiornaInput = z.object({
  attivitaId: z.string().min(1).describe("Id dell'attività (da lista_attivita)"),
  titolo: z.string().min(1).max(500).optional(),
  completata: z.boolean().optional().describe("true per spuntarla, false per riaprirla"),
  ...campi,
});

const aggiornaAttivitaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "aggiorna_attivita",
    kind: "write",
    description:
      "Modifica o completa un'attività personale: solo i campi passati cambiano, null toglie il " +
      "valore. Giorno e ora vanno insieme: se ne passi uno, l'altro mancante si azzera. " +
      "Completare un'attività ricorrente crea la successiva; completarla non cambia il task collegato.",
    inputSchema: aggiornaInput,
    execute: async (input) => {
      const { attivitaId, completata, ...q } = aggiornaInput.parse(input);
      const updated = await updateActivity(actor, attivitaId, { ...perService(q), completed: completata });
      return { aggiornata: riga(updated) };
    },
  });

const promuoviInput = z.object({
  attivitaId: z.string().min(1).describe("Id dell'attività (da lista_attivita)"),
});

const promuoviTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "promuovi_attivita_a_task",
    kind: "write",
    description:
      "Trasforma un'attività personale in un task del team assegnato all'utente (titolo, note, " +
      "priorità, scadenza, cliente e progetto passano al task) e li collega. Usalo quando " +
      "l'utente dice che una cosa da fare va condivisa o messa sulla kanban.",
    inputSchema: promuoviInput,
    execute: async (input) => {
      const { attivitaId } = promuoviInput.parse(input);
      const task = await promoteToTask(actor, attivitaId);
      return { task: { id: task.id, codice: task.code } };
    },
  });

/** Gruppo per buildAgentTools: lettura sempre (sono dati dell'utente), scritture con canWrite. */
export function buildAttivitaTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  const tools = [listaAttivitaTool(actor)];
  if (canWrite) tools.push(creaAttivitaTool(actor), aggiornaAttivitaTool(actor), promuoviTool(actor));
  return tools;
}
