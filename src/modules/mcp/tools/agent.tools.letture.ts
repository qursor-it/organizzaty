import { displayUserName } from "@/lib/user-name";
import { z } from "zod";
import { hasModuleAccess, type AuthUser } from "@/lib/permissions";
import { canReadNotes } from "@/modules/notes/note.permissions";
import { parseSheetContent } from "@/lib/sheet/sheet-model";
import { sheetToMarkdown, sheetToPlainText } from "@/lib/sheet/sheet-text";
import {
  type AgentToolDef,
  giorno,
  giornoOra,
  nomiUtenti,
  risolviEntityId,
  tool,
} from "./agent.toolkit";
import { canDownloadAttachment } from "@/modules/attachments/attachment.permissions";
import { attachmentEntityTypeSchema } from "@/modules/attachments/attachment.schema";
import { listAttachmentsPage } from "@/modules/attachments/attachment.service";
import { getClient } from "@/modules/clients/client.service";
import { commentEntityType } from "@/modules/comments/comment.schema";
import { listComments } from "@/modules/comments/comment.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import { getLead } from "@/modules/leads/lead.service";
import { getNote } from "@/modules/notes/note.service";
import { getProject } from "@/modules/projects/project.service";
import { listUserOptions } from "@/modules/users/user.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";

/**
 * Gruppo "letture di contesto" del registro dell'agente: le letture che
 * servono PRIMA di fare qualcos'altro — il testo intero di una nota prima
 * di riscriverla, i commenti di un'entità, i nomi dei colleghi da risolvere in
 * id, gli estremi dei file allegati, le board kanban da risolvere in
 * workspaceId. Tutti di classe `read`.
 *
 * Gate di offerta, per tool (i service rifanno comunque i loro controlli):
 *  - `getNote` e `listComments` non hanno un gate di modulo utile da
 *    anticipare qui (le note hanno privacy vera per-item, i commenti seguono
 *    l'entità commentata): offerti sempre, decide il service;
 *  - `listUserOptions` chiede solo un utente attivo — è lo stesso elenco di
 *    nomi che riempie i dropdown della UI, non la scheda utente (quella sta
 *    dietro `users:read`/`canListUsers`): offerto sempre;
 *  - `listAttachments` passa da `canDownloadAttachment`, che dipende
 *    dall'entità: "manage" per preventivi e fatture (allegati economici),
 *    "read" per tutto il resto. Il gate di offerta usa il caso più permissivo
 *    (un'entità non economica); sulle entità economiche il rifiuto arriva dal
 *    service, per-chiamata.
 */

/** Oltre questa soglia il contenuto di una nota viene troncato. */
const NOTA_MAX = 8000;

/** Oltre questa soglia il testo di un commento viene troncato. */
const COMMENTO_MAX = 500;

/**
 * HTML dell'editor → testo semplice. Stesso strip di lista_note in
 * agent.tools.ts, ma senza l'anteprima a 160 caratteri: qui serve il testo.
 */
function testoSemplice(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Contenuto di una nota come testo per il modello, secondo il tipo: il JSON
 * di un foglio o di un canvas, passato così com'è, sarebbe solo rumore (id
 * interni, coordinate). Il foglio diventa una tabella con i valori calcolati.
 */
export function testoNota(note: { type: string; content: string }): string {
  if (note.type === "SHEET") {
    return sheetToMarkdown(parseSheetContent(note.content)) || "(foglio vuoto)";
  }
  if (note.type === "CANVAS") return "(disegno canvas: contenuto non testuale)";
  return testoSemplice(note.content);
}

/** Anteprima corta per gli elenchi (lista_note). */
export function anteprimaNota(note: { type: string; content: string }): string {
  const testo =
    note.type === "SHEET"
      ? sheetToPlainText(parseSheetContent(note.content)).replace(/\s+/g, " ")
      : testoNota(note);
  return testo.slice(0, 160);
}

/** Troncamento dichiarato, come il corpo di leggi_comunicazione. */
function tronca(testo: string, max: number): string {
  return testo.length > max ? `${testo.slice(0, max)}… [troncato]` : testo;
}

/** Dimensione file per un umano: i byte grezzi non dicono niente al modello. */
function dimensioneLeggibile(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}


/** Nome leggibile di un collegamento, o null se il modulo non è accessibile. */
async function nomeCollegamento(carica: () => Promise<string>): Promise<string | null> {
  try {
    return await carica();
  } catch {
    return null;
  }
}

const leggiNotaInput = z.object({
  noteId: z.string().min(1).describe("Id della nota (da lista_note o `cerca`)"),
});

const leggiNotaTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "leggi_nota",
    kind: "read",
    description:
      "Il contenuto INTEGRALE di una nota (lista_note ne dà solo l'anteprima), in testo " +
      "semplice senza i tag dell'editor. Un foglio arriva come tabella markdown con i valori " +
      "calcolati (colonne A, B… e numeri di riga, per citare le celle); il suo contenuto non " +
      "si modifica con aggiorna_nota. Da usare sempre prima di aggiorna_nota, che " +
      "SOSTITUISCE il contenuto intero: senza averla letta riscriveresti la nota " +
      "buttando via quello che non conosci. Le note molto lunghe arrivano troncate — in " +
      "quel caso non riscriverla, dillo all'utente. Una nota privata di un altro utente " +
      "risulta inesistente.",
    inputSchema: leggiNotaInput,
    execute: async (input) => {
      const q = leggiNotaInput.parse(input);
      const n = await getNote(actor, q.noteId);
      // I collegamenti portano anche il nome leggibile: l'id serve al modello
      // per i tool, il nome al testo della risposta (regola 4: mai id grezzi
      // all'utente). Se il modulo del collegamento non è accessibile, resta
      // solo l'id, dichiarato come non risolto.
      const [cliente, progetto, lead] = await Promise.all([
        n.clientId
          ? nomeCollegamento(async () => (await getClient(actor, n.clientId!)).name)
          : Promise.resolve(null),
        n.projectId
          ? nomeCollegamento(async () => (await getProject(actor, n.projectId!)).name)
          : Promise.resolve(null),
        n.leadId
          ? nomeCollegamento(async () => (await getLead(actor, n.leadId!)).companyName)
          : Promise.resolve(null),
      ]);
      return {
        id: n.id,
        titolo: n.title,
        tipo: n.type === "SHEET" ? "foglio" : n.type === "CANVAS" ? "canvas" : "testo",
        sezione: n.kind === "KNOWLEDGE" ? "knowledge base" : "note",
        contenuto: tronca(testoNota(n), NOTA_MAX),
        // Solo i collegamenti che la nota espone: i task collegati (una nota
        // può averne più di uno) non sono in questa proiezione — non inventarli.
        collegamenti: {
          cliente: n.clientId ? { id: n.clientId, nome: cliente } : null,
          progetto: n.projectId ? { id: n.projectId, nome: progetto } : null,
          lead: n.leadId ? { id: n.leadId, nome: lead } : null,
        },
        pubblica: n.isPublic,
        aggiornata: giorno(n.updatedAt),
      };
    },
  });

const listaCommentiInput = z.object({
  entityType: commentEntityType.describe("Dove stanno i commenti: client, project o task"),
  entityId: z
    .string()
    .min(1)
    .describe("Id dell'entità commentata; per i task va bene anche il codice (es. HUB-12)"),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

const listaCommentiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_commenti",
    kind: "read",
    description:
      "I commenti scritti su un cliente, un progetto o un task, dal più recente (massimo " +
      "limit): chi ha scritto, quando e cosa. Usali per capire la discussione già avvenuta " +
      "prima di aggiungere aggiungi_commento o di rispondere a una domanda su un task. I " +
      "testi lunghi arrivano tagliati. Se non vedi l'entità commentata, i suoi commenti non " +
      "esistono per te.",
    inputSchema: listaCommentiInput,
    execute: async (input) => {
      const q = listaCommentiInput.parse(input);
      const entityId = await risolviEntityId(actor, q.entityType, q.entityId);
      const righe = await listComments(actor, {
        entityType: q.entityType,
        entityId,
        limit: q.limit,
        order: "desc",
      });
      return {
        commenti: righe.map((c) => ({
          autore: c.authorName,
          quando: giornoOra(c.createdAt),
          // Il corpo è HTML (editor con @mention): al modello serve il testo.
          testo: tronca(testoSemplice(c.body), COMMENTO_MAX),
        })),
      };
    },
  });

const listaUtentiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_utenti",
    kind: "read",
    description:
      "I colleghi con id e nome. Serve a una cosa sola: risolvere un NOME in un id " +
      "utente per i campi che vogliono un id (assignedToId dei task, partecipanti di un " +
      "evento). Per l'utente corrente non serve — 'me' è la scorciatoia che quei campi " +
      "accettano già. Se il nome chiesto non è in questo elenco, chiedi conferma invece " +
      "di scegliere l'id più somigliante.",
    inputSchema: z.object({}),
    execute: async () => {
      const utenti = await listUserOptions(actor);
      return {
        totale: utenti.length,
        utenti: utenti.map((u) => ({ id: u.id, nome: u.name })),
      };
    },
  });

const listaWorkspaceTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_workspace",
    description:
      "Le board kanban con le loro colonne: le condivise e le board private dell'utente (privata=true, es. la sua \"Personale\"). Per ognuna id, nome, chiave (il prefisso dei codici, es. \"HUB\"), privata e per ogni colonna nome e stato. Usalo per risolvere una board nominata dall'utente nel workspaceId di crea_task/aggiorna_task, e per i workspaceRef/columnRef di un import.",
    kind: "read",
    inputSchema: z.object({}),
    execute: async () => {
      const [condivise, private_] = await Promise.all([
        listWorkspaces(actor, false),
        listWorkspaces(actor, true),
      ]);
      return Promise.all(
        [...condivise, ...private_].map(async (w) => ({
          id: w.id,
          nome: w.name,
          chiave: w.key,
          privata: w.isPrivate,
          colonne: (await listColumns(w.id)).map((c) => ({
            id: c.id,
            nome: c.name,
            stato: c.status,
          })),
        })),
      );
    },
  });

const listaAllegatiInput = z.object({
  entityType: attachmentEntityTypeSchema.describe(
    "A cosa è allegato: client, project, quote, invoice, lead, task o note",
  ),
  entityId: z
    .string()
    .min(1)
    .describe("Id dell'entità; per i task va bene anche il codice (es. HUB-12)"),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

const listaAllegatiTool = (actor: AuthUser): AgentToolDef =>
  tool({
    name: "lista_allegati",
    kind: "read",
    description:
      "Gli estremi dei file allegati a un'entità: nome, tipo, dimensione, chi li ha " +
      "caricati e quando. `totale` è il totale vero, l'elenco è troncato a limit. Serve a " +
      "dire SE e QUALI documenti esistono (es. 'il contratto è allegato?'). Il contenuto " +
      "dei file NON arriva e non è leggibile da qui: per aprirli si passa dalla UI. Gli " +
      "allegati di preventivi e fatture richiedono i permessi sui dati economici.",
    inputSchema: listaAllegatiInput,
    execute: async (input) => {
      const q = listaAllegatiInput.parse(input);
      const entityId = await risolviEntityId(actor, q.entityType, q.entityId);
      const { items, total } = await listAttachmentsPage(
        actor,
        q.entityType,
        entityId,
        q.limit,
      );
      // I nomi si risolvono solo se c'è almeno un caricatore da nominare.
      const nomi = items.some((a) => a.uploadedById)
        ? await nomiUtenti(items.flatMap((a) => (a.uploadedById ? [a.uploadedById] : [])))
        : new Map<string, string>();
      return {
        totale: total,
        allegati: items.map((a) => ({
          nomeFile: a.fileName,
          tipo: a.mimeType,
          dimensione: dimensioneLeggibile(a.fileSize),
          caricatoDa: a.uploadedById ? displayUserName(nomi.get(a.uploadedById)) : null,
          quando: giorno(a.createdAt),
        })),
      };
    },
  });

/**
 * Tool di lettura di contesto disponibili per questo utente. Note, commenti ed
 * elenco nomi sono offerti sempre (decidono i service, per-item); gli allegati
 * seguono `canDownloadAttachment` nel suo caso più permissivo — un'entità non
 * economica — perché il permesso vero dipende dall'entità chiesta e viene
 * riverificato dal service a ogni chiamata.
 */
export function buildLettureTools(actor: AuthUser): AgentToolDef[] {
  const tools: AgentToolDef[] = [];
  if (canReadNotes(actor)) tools.push(leggiNotaTool(actor));
  tools.push(listaCommentiTool(actor), listaUtentiTool(actor));
  // Le board sono condivise e listWorkspaces filtra già per attore: basta il modulo.
  if (hasModuleAccess(actor, "workspaces", "read")) tools.push(listaWorkspaceTool(actor));
  if (canDownloadAttachment(actor, "client")) tools.push(listaAllegatiTool(actor));
  return tools;
}
