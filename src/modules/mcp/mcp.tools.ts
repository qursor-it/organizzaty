import { z } from "zod";
import { ConflictError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import {
  buildAgentTools,
  tool,
  type AgentToolDef,
} from "@/modules/mcp/tools/agent.tools";
import { canImportDocuments } from "@/modules/doc-import/doc-import.permissions";
import { importDocumentSchema } from "@/modules/doc-import/doc-import.schema";
import {
  consumeImportRateLimit,
  importDocument,
} from "@/modules/doc-import/doc-import.service";
import { listTasksByExternalIdPrefix } from "@/modules/tasks/task.service";
import { loadLoginUser } from "@/modules/users/user.service";
import { canMcpWrite } from "./mcp.permissions";

/**
 * Superficie tool del connettore MCP: il registro dei tool (tools/agent.tools.ts,
 * nato per l'agente in-app, poi rimosso) più i tool propri del connettore.
 *
 * Regole, coperte dai test anti-deriva in mcp.test.ts:
 * - allowlist per nome (MCP_REGISTRY_TOOL_NAMES): oggi, per scelta
 *   dell'utente (09/2026), è l'INTERO registro. Resta una lista esplicita
 *   (non un "tutti" implicito): un tool nuovo nel registro finisce su MCP solo
 *   aggiungendolo qui, e il test di parità in mcp.test.ts avvisa se lo si
 *   dimentica;
 * - da un client esterno non si cancella nulla: il registro non ha tool di
 *   cancellazione, salvo `elimina_preventivo`, che il service limita alle
 *   bozze mai uscite (senza PDF, versioni o cambi di stato);
 * - doppio cancello invariato: la chiave `mcp` apre il connettore, ma ogni
 *   gruppo è OFFERTO solo con i permessi del modulo sorgente e i service
 *   rifanno i loro controlli (un client senza accesso ai soldi i tool
 *   economici non li vede nemmeno).
 */

/** Tool del registro esposti su MCP (tutti). */
export const MCP_REGISTRY_TOOL_NAMES = [
  // Letture di base
  "cerca",
  "quadro_task",
  "lista_task",
  "leggi_task",
  "scheda_cliente",
  "clienti_da_ricontattare",
  "lista_note",
  "lista_cartelle_note",
  "lista_comunicazioni",
  "leggi_comunicazione",
  "lista_progetti",
  "lista_email",
  "lista_incassi",
  "lista_spese",
  "lista_incassi_ricorrenti",
  "lista_costi_fissi",
  "lista_audit",
  // Calendario e proposte call
  "lista_eventi",
  "leggi_evento",
  "crea_evento",
  "aggiorna_evento",
  "rispondi_evento",
  // Attività personali (stile Todoist)
  "lista_attivita",
  "crea_attivita",
  "aggiorna_attivita",
  "promuovi_attivita_a_task",
  "lista_proposte_call",
  "crea_proposta_call",
  "conferma_slot",
  "annulla_proposta_call",
  // Lead
  "lista_lead",
  "scheda_lead",
  "lead_da_ricontattare",
  "crea_lead",
  "aggiorna_lead",
  "converti_lead",
  // Preventivi
  "lista_preventivi",
  "leggi_preventivo",
  "preventivi_senza_fattura",
  "crea_preventivo",
  "aggiorna_preventivo",
  "compila_preventivo",
  "cambia_stato_preventivo",
  "cambia_attribuzione_preventivo",
  "genera_pdf_preventivo",
  "elimina_preventivo",
  // Fatture
  "lista_fatture",
  "leggi_fattura",
  "crea_fattura",
  "crea_fattura_da_preventivo",
  "aggiorna_fattura",
  "cambia_stato_fattura",
  // Soldi (sola lettura) e visione d'insieme
  "saldo_conti",
  "lista_movimenti",
  "estratto_conto",
  "finanza_personale",
  "quadro_generale",
  "previsione_finanziaria",
  "timeline_cliente",
  // Letture di contesto
  "leggi_nota",
  "lista_commenti",
  "lista_utenti",
  "lista_allegati",
  "lista_workspace",
  // Scritture di base
  "crea_task",
  "aggiorna_task",
  "registra_ore",
  "crea_nota",
  "aggiorna_nota",
  "aggiungi_commento",
  // Clienti, progetti, moduli economici
  "crea_cliente",
  "aggiorna_cliente",
  "crea_contatto",
  "aggiorna_contatto",
  "crea_progetto",
  "aggiorna_progetto",
  "crea_incasso",
  "aggiorna_incasso",
  "crea_spesa",
  "aggiorna_spesa",
  "crea_incasso_ricorrente",
  "aggiorna_incasso_ricorrente",
  "crea_costo_fisso",
  "aggiorna_costo_fisso",
] as const;

/** Tool definiti solo qui (import e letture di contesto per costruire i ref). */
export const MCP_ONLY_TOOL_NAMES = [
  "whoami",
  "importa_documento",
  "lista_import",
] as const;

export const MCP_TOOL_NAMES = [
  ...MCP_REGISTRY_TOOL_NAMES,
  ...MCP_ONLY_TOOL_NAMES,
] as const;

const whoamiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "whoami",
    description:
      "L'account Organizzaty a cui è collegato questo connettore: nome, email, ruolo, se è il " +
      "service account condiviso e se il token può scrivere. Usalo quando l'utente chiede con " +
      "chi sei collegato, o prima di agire sui suoi dati personali.",
    kind: "read",
    inputSchema: z.object({}),
    execute: async () => {
      const user = await loadLoginUser(actor.id);
      return {
        id: actor.id,
        nome: user?.name ?? null,
        email: user?.email ?? null,
        ruolo: actor.role,
        serviceAccount: actor.isServiceAccount ?? false,
        scrittura: canMcpWrite(actor),
      };
    },
  });

const listaImportTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_import",
    description:
      "I documenti gia' importati (source.ref) con quanti task ciascuno e i loro codici. Usalo PRIMA di importare: se il documento e' gia' noto con un altro ref, passa source.previousRef invece di creare duplicati.",
    kind: "read",
    inputSchema: z.object({}),
    execute: async () => {
      const tasks = await listTasksByExternalIdPrefix(actor, "claude:");
      const byRef = new Map<string, { codici: (string | null)[]; totale: number }>();
      for (const task of tasks) {
        // externalId = "claude:<ref>#<key>"; il ref non puo' contenere "#".
        const ref = (task.externalId ?? "").slice("claude:".length).split("#")[0];
        const group = byRef.get(ref) ?? { codici: [], totale: 0 };
        group.totale += 1;
        if (task.code) group.codici.push(task.code);
        byRef.set(ref, group);
      }
      return [...byRef.entries()].map(([ref, g]) => ({
        ref,
        task: g.totale,
        codici: g.codici,
      }));
    },
  });

const importaDocumentoTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "importa_documento",
    description:
      "Trasforma un documento markdown in una nota e N task kanban, in modo idempotente: ri-eseguire lo stesso source.ref aggiorna invece di duplicare. mode \"plan\" (default) mostra il diff SENZA scrivere: usalo prima, mostra l'esito all'utente, e solo dopo conferma ripeti con \"apply\". La board vince sullo stato: status/columnRef valgono solo alla creazione, e l'import non riassegna task gia' assegnati. L'esito ritorna i codici (es. HUB-42): riscrivili nel documento come existingCode, cosi' i run successivi restano ancorati anche se il file viene rinominato. Gli assigneeRef si abbinano al nome utente ESATTO: leggi prima lista_utenti.",
    kind: "write",
    inputSchema: importDocumentSchema,
    execute: async (input) => {
      // Stesso bucket della route REST (chiave `doc-import:<attore>`): via MCP
      // /api/v1/import/documents non viene mai toccata, e un tetto per-ingresso
      // si aggirerebbe cambiando ingresso. Il rate limit dell'endpoint MCP è
      // un'altra cosa: conta le tool call, non gli import.
      const limit = await consumeImportRateLimit(actor.id);
      if (!limit.ok) {
        throw new ConflictError(
          `Troppi import ravvicinati: riprova tra ${Math.ceil(limit.retryAfterMs / 1000)} secondi.`,
        );
      }
      return importDocument(actor, input);
    },
  });

/**
 * Costruisce la superficie MCP per l'attore: selezione del registro (gia'
 * filtrato dai permessi sui dati) + tool propri. Il gate di scrittura e' la
 * chiave `mcp`.
 */
export function buildMcpTools(actor: AuthUser): AgentToolDef[] {
  const allowed = new Set<string>(MCP_REGISTRY_TOOL_NAMES);
  const fromRegistry = buildAgentTools(actor, { canWrite: canMcpWrite(actor) }).filter((t) =>
    allowed.has(t.name),
  );

  // lista_import e' lettura: serve anche a un client read-only per capire lo
  // stato; solo l'import vero e proprio e' dietro il gate di scrittura.
  // (lista_utenti e lista_workspace non sono piu' qui: arrivano dal registro,
  // gruppo letture.)
  const own: AgentToolDef[] = [whoamiTool(actor), listaImportTool(actor)];
  if (canMcpWrite(actor) && canImportDocuments(actor)) {
    own.push(importaDocumentoTool(actor));
  }
  return [...fromRegistry, ...own];
}
