import { z } from "zod";
import { TaskPriority, TaskStatus } from "@/generated/prisma/client";

/**
 * Contratto di import di un documento (connettore Claude — vedi
 * docs/epic/connettore-claude-mcp.md, § "Contratto di import").
 *
 * Il payload è *dati strutturati, non istruzioni*: nessun campo esegue
 * alcunché, il tetto è 50 task e il default di `mode` è "plan" (l'umano vede
 * il piano prima che venga scritto). È la difesa di fondo contro un documento
 * non fidato, di cui Claude è solo il traduttore.
 *
 * Tre stati dell'opzionalità, la regola che rende sicuro un payload generato
 * da un LLM: campo **assente** = non toccare, `null` = azzera, valorizzato =
 * imposta. Un modello che rigenera il documento e dimentica `dueDate` non
 * deve cancellare la scadenza che un umano ha messo.
 */

/** Namespace degli externalId prodotti da questo connettore. */
export const EXTERNAL_ID_NAMESPACE = "claude";

/**
 * Riferimento stabile del documento (es. "docs/plans/connettore.md").
 * Vieta spazi e '#' perché è metà dell'externalId: senza questo divieto la
 * decomposizione `<namespace>:<ref>#<key>` sarebbe ambigua.
 */
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Chiave stabile di un task dentro il documento, decisa dall'autore. */
const KEY_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

/** Codice assegnato da HUB (es. "HUB-42"). Stesso pattern di task.service.ts. */
const CODE_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/;

/** Data a precisione giorno: le scadenze del documento non hanno un orario. */
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Riferimento testuale a un'entità di HUB (id, codice naturale o nome). */
const refString = (max = 200) => z.string().trim().min(1, "Riferimento vuoto").max(max);

export const docSourceSchema = z.object({
  ref: z
    .string()
    .trim()
    .min(1, "Riferimento del documento richiesto")
    .max(180)
    .regex(REF_PATTERN, "Il riferimento non può contenere spazi o '#'"),
  title: z.string().trim().min(1, "Titolo del documento richiesto").max(300),
  /** Hash git o data: sola diagnostica, finisce in audit e nel commento di fallback. */
  revision: z.string().trim().max(64).optional(),
  /** Riferimento precedente, quando il documento è stato rinominato (vedi merge). */
  previousRef: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(REF_PATTERN, "Il riferimento non può contenere spazi o '#'")
    .optional(),
});

export const importTaskSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "Chiave del task richiesta")
    .max(64)
    .regex(KEY_PATTERN, "Ammessi lettere, cifre, '.', '_' e '-' (niente spazi)"),
  /**
   * Codice già assegnato da HUB. Se il documento lo porta VINCE sulla key:
   * è l'identità più stabile che esista (la assegna HUB, è @unique, e nessuna
   * riscrittura del documento la può inventare diversa).
   */
  existingCode: z
    .string()
    .trim()
    .regex(CODE_PATTERN, "Formato atteso: \"HUB-42\"")
    .optional(),
  title: z.string().trim().min(1, "Titolo richiesto").max(300),
  descriptionMarkdown: z.string().max(20000).nullable().optional(),
  /**
   * `status` e `columnRef` valgono SOLO alla creazione: su un task esistente
   * sono ignorati in silenzio. È il comportamento documentato, non un'anomalia
   * — la board vince sullo stato, il documento vince sul contenuto.
   */
  status: z.nativeEnum(TaskStatus).optional(),
  columnRef: refString().optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  dueDate: z
    .string()
    .regex(DAY_KEY_PATTERN, "Formato atteso: YYYY-MM-DD")
    .nullable()
    .optional(),
  startDate: z
    .string()
    .regex(DAY_KEY_PATTERN, "Formato atteso: YYYY-MM-DD")
    .nullable()
    .optional(),
  estimatedHours: z.number().min(0).max(9999).nullable().optional(),
  assigneeRef: refString().nullable().optional(),
  clientRef: refString().nullable().optional(),
  projectRef: refString().nullable().optional(),
  /** Identità = titolo esatto: si aggiungono i mancanti, non si cancellano mai. */
  subtasks: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
});

export const importNoteSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  contentMarkdown: z.string().trim().min(1, "Contenuto richiesto").max(200000),
  /**
   * I collegamenti (cliente, progetto, cartella) valgono alla creazione:
   * `updateNoteSchema` espone solo titolo e contenuto, quindi su una nota già
   * importata non vengono ri-agganciati. Stessa dottrina di `status` sui task.
   */
  clientRef: refString().nullable().optional(),
  projectRef: refString().nullable().optional(),
  folderRef: refString().nullable().optional(),
  /**
   * Default "public": le note hanno privacy vera (nessun bypass owner/admin,
   * vedi note.permissions.ts) e una nota creata dal service account senza
   * visibilità esplicita non la vedrebbe nessun altro.
   */
  visibility: z.enum(["public", "private"]).default("public"),
  allowedViewerRefs: z.array(refString()).max(50).optional(),
});

export const importDocumentSchema = z
  .object({
    source: docSourceSchema,
    workspaceRef: refString(),
    note: importNoteSchema.optional(),
    /** Tetto a 50: rende non distruttivo il timeout su import grossi (rischio 3). */
    tasks: z.array(importTaskSchema).max(50).default([]),
    mode: z.enum(["plan", "apply"]).default("plan"),
    onUnresolvedRef: z.enum(["fail", "skip", "ignore"]).default("fail"),
  })
  .refine((doc) => doc.note !== undefined || doc.tasks.length > 0, {
    message: "Un import deve contenere almeno una nota o un task",
  })
  .superRefine((doc, ctx) => {
    // Le key sono case-insensitive per il dedup (l'externalId le normalizza in
    // minuscolo): due key che differiscono solo per maiuscole punterebbero allo
    // stesso task, quindi il documento è ambiguo e va rifiutato, non risolto.
    const seen = new Map<string, number>();
    doc.tasks.forEach((task, index) => {
      const normalized = task.key.toLowerCase();
      const first = seen.get(normalized);
      if (first === undefined) {
        seen.set(normalized, index);
        return;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tasks", index, "key"],
        message: `Chiave "${task.key}" già usata dal task #${first + 1}: le chiavi sono uniche nel documento (maiuscole/minuscole equivalenti)`,
      });
    });

    // Due voci che dichiarano lo stesso `existingCode` puntano allo stesso
    // task di HUB: la seconda riscriverebbe la prima nello stesso run, e il
    // risultato dipenderebbe dall'ordine. Il documento è ambiguo, non
    // risolvibile — come per le key, si rifiuta.
    const codes = new Map<string, number>();
    doc.tasks.forEach((task, index) => {
      if (!task.existingCode) return;
      const normalized = task.existingCode.toUpperCase();
      const first = codes.get(normalized);
      if (first === undefined) {
        codes.set(normalized, index);
        return;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tasks", index, "existingCode"],
        message: `Codice "${task.existingCode}" già dichiarato dal task #${first + 1}: due voci non possono puntare allo stesso task`,
      });
    });
  });

/**
 * Prefisso degli externalId di un documento ("claude:docs/x.md#"). È la base
 * del diff (listTasksByExternalIdPrefix) e della guardia sull'adozione: un
 * task ancorato a un prefisso diverso appartiene a un altro documento.
 */
export function buildSourcePrefix(sourceRef: string): string {
  return `${EXTERNAL_ID_NAMESPACE}:${sourceRef}#`;
}

/**
 * Ancora di idempotenza di un task: `claude:<source.ref>#<key>`.
 * La key è normalizzata in minuscolo perché il dedup nel documento è
 * case-insensitive: l'identità deve esserlo di conseguenza, altrimenti
 * "Auth" e "auth" creerebbero due task per la stessa riga del piano.
 */
export function buildTaskExternalId(sourceRef: string, key: string): string {
  return `${buildSourcePrefix(sourceRef)}${key.toLowerCase()}`;
}

/**
 * Ancora della nota del documento: `claude:<source.ref>#note`.
 * Nessuna collisione con un task di key "note": Task.externalId e
 * Note.externalId sono colonne unique separate, su tabelle diverse.
 */
export function buildNoteExternalId(sourceRef: string): string {
  return `${buildSourcePrefix(sourceRef)}note`;
}
