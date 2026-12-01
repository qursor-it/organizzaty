import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { APP_TIMEZONE, dayKeyInTz, formatRome } from "@/lib/datetime";
import { AppError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";
import type { AgentToolName } from "./agent.labels";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canReadProjects } from "@/modules/projects/project.permissions";
import { listProjectOptions } from "@/modules/projects/project.service";
import { resolveUserNames } from "@/modules/users/user.service";

/**
 * Attrezzi condivisi tra il registro dei tool dell'agente (agent.tools.ts) e
 * i gruppi per dominio (agent.tools.<gruppo>.ts): tipi, involucro degli
 * errori e utilità di proiezione. Estratti dal registro monolitico quando i
 * gruppi nuovi (calendario, lead, preventivi, fatture, soldi, visione…)
 * hanno reso necessario dividere il file. Le regole di progetto — proiezioni
 * compatte, errori didattici, descrizioni italiane curate — restano quelle
 * documentate in testa a agent.tools.ts.
 */

/** Classe del tool: `write` arriva su MCP solo col gate di scrittura del connettore. */
export type AgentToolKind = "read" | "write";

export interface AgentToolDef {
  // Tipizzato su AgentToolName (agent.labels.ts): un tool con un nome privo
  // di etichetta non compila, invece di mostrare il nome tecnico grezzo in UI.
  name: AgentToolName;
  description: string;
  inputSchema: z.ZodType;
  execute: (input: unknown) => Promise<unknown>;
  kind: AgentToolKind;
}

/**
 * Data → "YYYY-MM-DD" (o null) nel fuso Europe/Rome, lo stesso con cui l'app
 * mostra le date. Mai UTC: un istante italiano tra 00:00 e 02:00 (ora legale)
 * cade nel giorno UTC precedente e mostrerebbe una data sbagliata di un giorno.
 */
export function giorno(d: Date | null | undefined): string | null {
  return d ? dayKeyInTz(d) : null;
}

/**
 * Data+ora → "YYYY-MM-DD HH:mm" (o null) in ora italiana, per le entità in cui
 * l'orario conta (eventi calendario, slot delle proposte call, audit).
 */
export function giornoOra(d: Date | null | undefined): string | null {
  return d ? formatInTimeZone(d, APP_TIMEZONE, "yyyy-MM-dd HH:mm") : null;
}

/**
 * La data di oggi in ora italiana, per il prompt di sistema: senza, il modello
 * non ha modo di sapere cosa significa "domani" o "questa settimana" e
 * inventa date. Formato doppio: leggibile ("martedì 22 settembre 2026") per il
 * testo della risposta, ISO ("2026-09-22") per gli argomenti dei tool.
 */
export function oggiInOraItaliana(now: Date = new Date()): string {
  const leggibile = formatRome(now, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `${leggibile} (${dayKeyInTz(now)})`;
}

/**
 * Involucro comune degli `execute`: gli errori applicativi tipizzati diventano
 * un payload `{ errore }` leggibile dal modello (che può correggersi al giro
 * dopo), invece di far fallire il tool call. Tutto il resto risale: un bug
 * deve rompere, non diventare una frase.
 */
export function conErroriDidattici(
  fn: (input: unknown) => Promise<unknown>,
): (input: unknown) => Promise<unknown> {
  return async (input) => {
    try {
      return await fn(input);
    } catch (error) {
      if (error instanceof AppError) {
        return { errore: `${error.code}: ${error.message}` };
      }
      if (error instanceof z.ZodError) {
        return {
          errore: `VALIDATION_ERROR: input del tool non valido — ${error.issues
            .map((i) => `${i.path.join(".") || "(radice)"}: ${i.message}`)
            .join("; ")}`,
        };
      }
      throw error;
    }
  };
}

export function tool(def: AgentToolDef): AgentToolDef {
  return { ...def, execute: conErroriDidattici(def.execute) };
}

/** Nomi di clienti e progetti per decorare le righe (due query leggere). */
export async function nomiPerTask(actor: AuthUser) {
  const [clienti, progetti] = await Promise.all([
    canReadClients(actor) ? listClientOptions(actor) : Promise.resolve([]),
    canReadProjects(actor) ? listProjectOptions(actor) : Promise.resolve([]),
  ]);
  return {
    cliente: new Map(clienti.map((c) => [c.id, c.name])),
    progetto: new Map(progetti.map((p) => [p.id, p.name])),
  };
}

/**
 * Nomi degli utenti per id, solo per mostrarli: tutti i membri dell'azienda,
 * attivi o no. Chi manca dalla mappa non e' piu' membro ("Ex membro").
 */
export async function nomiUtenti(ids: string[]): Promise<Map<string, string>> {
  return resolveUserNames(ids);
}

/**
 * "me" nei campi assegnatario/partecipante si risolve QUI, sempre prima di
 * chiamare il service: così i gate dei service (es. `ensureAssignmentAllowed`
 * in task.service.ts) restano gli unici, sull'id vero dell'attore — e il
 * modello non ha mai bisogno di conoscere o indovinare un id utente per
 * l'auto-assegnazione.
 */
export function risolviAssegnatario(
  actor: AuthUser,
  assignedToId: string | undefined,
): string | undefined {
  return assignedToId === "me" ? actor.id : assignedToId;
}

/**
 * L'entityId di un'entità commentabile/allegabile: per i task accetta anche il
 * codice HUB-xx e lo risolve nell'id vero, come già fa aggiorna_task. Senza, lo stesso codice funzionava su alcuni tool e falliva su
 * altri — un rifiuto che il modello non può spiegarsi.
 */
export async function risolviEntityId(
  actor: AuthUser,
  entityType: string,
  entityId: string,
): Promise<string> {
  if (entityType !== "task") return entityId;
  const { getTask } = await import("@/modules/tasks/task.service");
  return (await getTask(actor, entityId)).id;
}

export const ASSEGNATARIO_DESCRIZIONE =
  "Assegnatario: id utente, oppure 'me' per assegnare all'utente corrente (usalo quando " +
  "chiede di assegnare 'a me'/'a me stesso', senza chiedergli l'id).";
