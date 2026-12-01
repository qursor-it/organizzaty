import { z } from "zod";
import { CallProposalStatus } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import { type AgentToolDef, nomiPerTask, risolviAssegnatario, tool } from "./agent.toolkit";
import { oraInput, oraItaliana, oraItalianaToUtc } from "./agent.tools.calendario";
import { canManageCallProposals } from "@/modules/call-proposals/call-proposal.permissions";
import { MAX_SLOTS } from "@/modules/call-proposals/call-proposal.schema";
import {
  cancelProposal,
  confirmSlot,
  createProposal,
  getProposal,
  listProposals,
} from "@/modules/call-proposals/call-proposal.service";

/**
 * Gruppo PROPOSTE CALL del registro tool dell'agente in-app: adattatori
 * sottili sopra call-proposal.service, stesse regole di stile del registro
 * (vedi testa di agent.tools.ts). Una proposta è il passo PRIMA dell'evento —
 * 1-5 orari candidati, si raccolgono le disponibilità, poi uno si conferma e
 * diventa un CalendarEvent.
 *
 * Orari: stesso trattamento del gruppo calendario (helper importati da
 * agent.tools.calendario.ts, unica fonte del contratto di fuso) — in ingresso
 * "YYYY-MM-DD HH:mm" è ora di parete italiana, in uscita si riformatta in ora
 * italiana. Vedi la testa di quel file per il perché.
 *
 * `CallProposal.publicToken` — il segreto del link pubblico /call/<token> —
 * NON compare in nessuna proiezione di questo file: chi ha quel token risponde
 * alla proposta senza autenticarsi, e un token finito nel testo di una chat (o
 * nel contesto del modello) è un token condiviso per sempre. Delle proposte
 * condivise esternamente si riporta solo il fatto che lo siano.
 */

/** Voti sintetici: quante persone si sono dichiarate disponibili su uno slot. */
interface RigaSlot {
  id: string;
  inizio: string | null;
  fine: string | null;
  disponibili: number;
  sceltoDalDestinatario: boolean;
}

interface RigaProposta {
  id: string;
  titolo: string;
  stato: CallProposalStatus;
  cliente: string | null;
  condivisaEsternamente: boolean;
  rifiutataDalDestinatario: boolean;
  slot: RigaSlot[];
}

/* ── Lettura ── */

const listaProposteInput = z.object({
  clientId: z
    .string()
    .min(1)
    .optional()
    .describe("Solo le proposte di questo cliente (id da `cerca`)"),
  status: z
    .nativeEnum(CallProposalStatus)
    .optional()
    .describe("pending (in attesa), confirmed (orario deciso), cancelled (annullata)"),
  search: z.string().optional().describe("Ricerca libera nel titolo"),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

const listaProposteTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_proposte_call",
    kind: "read",
    description:
      "Le proposte di call con i loro orari candidati, dalla più recente: per ogni orario " +
      "quante persone si sono dette disponibili e se è quello scelto dal destinatario " +
      "esterno. Usala per sapere cosa è in attesa di conferma (status pending) o per " +
      "recuperare gli id da passare a conferma_slot. Gli orari sono in ora italiana. Una " +
      "proposta confermata è già diventata un evento in calendario: per quello usa " +
      "lista_eventi.",
    inputSchema: listaProposteInput,
    execute: async (input) => {
      const q = listaProposteInput.parse(input);
      const [result, nomi] = await Promise.all([
        listProposals(actor, {
          clientId: q.clientId,
          status: q.status,
          search: q.search,
          page: 1,
          pageSize: q.limit,
        }),
        nomiPerTask(actor),
      ]);
      const proposte: RigaProposta[] = result.items.map((p) => ({
        id: p.id,
        titolo: p.title,
        stato: p.status,
        cliente: p.clientId ? (nomi.cliente.get(p.clientId) ?? null) : null,
        // Solo il fatto che esista un link pubblico, MAI il token.
        condivisaEsternamente: p.publicToken !== null,
        rifiutataDalDestinatario: p.externalDeclinedAt !== null,
        slot: p.slots
          .map((s) => ({
            id: s.id,
            inizio: oraItaliana(s.startAt),
            fine: oraItaliana(s.endAt),
            disponibili: s.voterUserIds.length,
            sceltoDalDestinatario:
              p.externalSelectedSlotIds.includes(s.id) || p.confirmedSlotId === s.id,
          }))
          .sort((a, b) => (a.inizio ?? "").localeCompare(b.inizio ?? "")),
      }));
      return { totale: result.total, proposte };
    },
  });

/* ── Scritture. Il voto sugli orari NON è qui: resta nella UI, dove ognuno
      dichiara la propria disponibilità in prima persona. ── */

const creaPropostaInput = z.object({
  title: z.string().min(1).max(300).describe("Titolo della call (es. 'Kickoff progetto sito')"),
  description: z.string().max(5000).optional(),
  clientId: z.string().min(1).optional().describe("Cliente collegato (id da `cerca`)"),
  invitedUserIds: z
    .array(z.string().min(1))
    .max(50)
    .optional()
    .describe(
      "Interessati interni: array di id utente, con 'me' per l'utente corrente (usalo " +
        "quando dice 'metti anche me', senza chiedergli l'id). Vengono avvisati e potranno " +
        "votare gli orari nell'app.",
    ),
  externalGuestEmails: z
    .array(z.string().email())
    .optional()
    .describe("Email degli interessati esterni (non utenti HUB)"),
  shareExternally: z
    .boolean()
    .default(false)
    .describe(
      "true genera il link pubblico da mandare al destinatario esterno. Il link NON passa " +
        "da qui: si copia dalla pagina della proposta nell'app.",
    ),
  slots: z
    .array(
      z
        .object({
          startAt: oraInput("Inizio, ora italiana: YYYY-MM-DD HH:mm"),
          endAt: oraInput("Fine, ora italiana: YYYY-MM-DD HH:mm"),
        })
        .refine((s) => s.startAt < s.endAt, {
          message: "L'inizio deve precedere la fine",
          path: ["endAt"],
        }),
    )
    .min(1, "Serve almeno un orario candidato")
    .max(MAX_SLOTS, `Massimo ${MAX_SLOTS} orari candidati`)
    .describe("Gli orari candidati (da 1 a 5), tutti nel futuro"),
});

const creaPropostaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "crea_proposta_call",
    kind: "write",
    description:
      "Crea una proposta di call con più orari candidati, da usare quando l'orario è ancora " +
      "da concordare (se invece è già deciso, crea direttamente l'evento con crea_evento). " +
      "Usalo SOLO quando l'utente chiede esplicitamente di proporre una call. Gli orari che " +
      "passi sono intesi come ORA ITALIANA, come li dice l'utente: non convertirli tu, e " +
      "devono essere nel futuro. Il voto sulle disponibilità avviene nell'app, non da qui: " +
      "tu proponi gli orari, poi si conferma con conferma_slot.",
    inputSchema: creaPropostaInput,
    execute: async (input) => {
      const q = creaPropostaInput.parse(input);
      const p = await createProposal(actor, {
        title: q.title,
        description: q.description,
        clientId: q.clientId,
        // "me" risolto qui, come per i partecipanti di un evento.
        invitedUserIds: q.invitedUserIds
          ? [...new Set(q.invitedUserIds.map((id) => risolviAssegnatario(actor, id) ?? id))]
          : undefined,
        externalGuestEmails: q.externalGuestEmails,
        shareExternally: q.shareExternally,
        slots: q.slots.map((s) => ({
          startAt: oraItalianaToUtc(s.startAt),
          endAt: oraItalianaToUtc(s.endAt),
        })),
      });
      return {
        creata: {
          id: p.id,
          titolo: p.title,
          stato: p.status,
          condivisaEsternamente: p.publicToken !== null,
          slot: p.slots.map((s) => ({
            id: s.id,
            inizio: oraItaliana(s.startAt),
            fine: oraItaliana(s.endAt),
          })),
        },
      };
    },
  });

const confermaSlotInput = z.object({
  proposalId: z.string().min(1).describe("Id della proposta (da lista_proposte_call)"),
  slotId: z
    .string()
    .min(1)
    .describe("Id dell'orario candidato da confermare (da lista_proposte_call)"),
});

const confermaSlotTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "conferma_slot",
    kind: "write",
    description:
      "Chiude una proposta scegliendo uno degli orari candidati: la proposta passa a " +
      "confirmed e nasce l'evento in calendario, con gli interessati interni come " +
      "partecipanti e gli esterni come ospiti. Operazione a senso unico (non si torna " +
      "pending), quindi usala SOLO quando l'utente indica chiaramente quale orario " +
      "confermare. Confermare è riservato a chi ha creato la proposta o ha la gestione del " +
      "modulo. Riporta nel testo l'evento creato con la sua data.",
    inputSchema: confermaSlotInput,
    execute: async (input) => {
      const { proposalId, slotId } = confermaSlotInput.parse(input);
      const p = await confirmSlot(actor, proposalId, { slotId });
      const slot = p.slots.find((s) => s.id === p.confirmedSlotId);
      return {
        confermata: { id: p.id, titolo: p.title, stato: p.status },
        // L'evento è creato dal service col titolo della proposta e gli orari
        // dello slot confermato: riportarlo così non costa una lettura in più
        // del calendario (che questo utente potrebbe anche non avere).
        eventoCreato: p.confirmedEventId
          ? {
              id: p.confirmedEventId,
              titolo: p.title,
              inizio: oraItaliana(slot?.startAt),
              fine: oraItaliana(slot?.endAt),
            }
          : null,
      };
    },
  });

const annullaPropostaInput = z.object({
  proposalId: z.string().min(1).describe("Id della proposta (da lista_proposte_call)"),
});

const annullaPropostaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "annulla_proposta_call",
    kind: "write",
    description:
      "Annulla una proposta di call ancora in attesa: il link pubblico non accetta più " +
      "risposte e l'orario non si potrà più confermare (la proposta resta consultabile in " +
      "stato cancelled, non viene cancellata). Usalo SOLO su richiesta esplicita " +
      "dell'utente: se la call va solo spostata su altri orari, non annullare nulla. " +
      "Annullare è riservato a chi ha creato la proposta o ha la gestione del modulo.",
    inputSchema: annullaPropostaInput,
    execute: async (input) => {
      const { proposalId } = annullaPropostaInput.parse(input);
      // Il titolo prima: serve per dichiarare cosa è stato annullato.
      const prima = await getProposal(actor, proposalId);
      await cancelProposal(actor, proposalId);
      return { annullata: { id: proposalId, titolo: prima.title } };
    },
  });

/**
 * Gate di offerta del gruppo: `canManageCallProposals` (livello write sul
 * modulo) è il gate di lettura vero del service, quindi chi non lo passa non
 * vede nemmeno la lista. Conferma e annullamento hanno un gate più fine
 * (`canConfirmOrCancelProposal`: creatore oppure "manage"), che dipende dalla
 * singola proposta e non dall'utente: lì l'ultima parola resta al service.
 */
export function buildProposteTools(actor: AuthUser, canWrite: boolean): AgentToolDef[] {
  if (!canManageCallProposals(actor)) return [];
  const tools: AgentToolDef[] = [listaProposteTool(actor)];
  if (!canWrite) return tools;
  tools.push(creaPropostaTool(actor), confermaSlotTool(actor), annullaPropostaTool(actor));
  return tools;
}
