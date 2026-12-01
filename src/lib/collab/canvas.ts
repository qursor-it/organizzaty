/**
 * Modello dati canvas (Excalidraw) per il flusso collaborativo.
 *
 * Framework-free (niente React, Excalidraw, o runtime Prisma) — condiviso
 * tra l'app Next.js e il sidecar Node, come registry.ts.
 *
 * La scena vive in una Y.Map("elements") keyed by element.id; l'ordine
 * visivo (z-order) è preservato dal campo `index` fractional di Excalidraw.
 */

import type * as Y from "yjs";

export const CANVAS_ELEMENTS_KEY = "elements";
export const CANVAS_FILES_KEY = "files";

/**
 * Riferimento leggero a un'immagine del canvas: il binario vive nello storage
 * allegati (Attachment con entityType "note"), nel doc Yjs viaggia solo il
 * mapping fileId Excalidraw → attachmentId. Mai dataURL nel doc: il sidecar
 * ha un cap di 1 MB sullo stato persistito (MAX_STORE_BYTES in hooks.ts).
 */
export interface CanvasFileRef {
  attachmentId: string;
  mimeType: string;
}

export function isCanvasFileRef(v: unknown): v is CanvasFileRef {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return typeof obj.attachmentId === "string" && typeof obj.mimeType === "string";
}

/** Mapping fileId → CanvasFileRef dalla Y.Map "files" del doc. */
export function filesFromDoc(ydoc: Y.Doc): Record<string, CanvasFileRef> {
  const map = ydoc.getMap(CANVAS_FILES_KEY);
  const files: Record<string, CanvasFileRef> = {};
  map.forEach((val, key) => {
    if (isCanvasFileRef(val)) files[key] = val;
  });
  return files;
}

interface CanvasElement {
  id: string;
  version: number;
  versionNonce: number;
  index?: string;
  isDeleted?: boolean;
  [key: string]: unknown;
}

export function isCanvasElement(v: unknown): v is CanvasElement {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return typeof obj.id === "string" && typeof obj.version === "number";
}

export function elementsFromDoc(ydoc: Y.Doc): CanvasElement[] {
  const map = ydoc.getMap(CANVAS_ELEMENTS_KEY);
  const elements: CanvasElement[] = [];
  map.forEach((val) => {
    // Clone in lettura: questi elementi finiscono in Excalidraw (initialData/
    // updateScene), che li MUTA in place durante drag/disegno. Se passassimo i
    // riferimenti salvati nella mappa, le mutazioni corromperebbero il confronto
    // LWW di applyElementsToMap (vedi nota lì).
    if (isCanvasElement(val)) elements.push(structuredClone(val));
  });
  elements.sort((a, b) => {
    const ai = a.index ?? "";
    const bi = b.index ?? "";
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
  return elements;
}

/**
 * Proiezione JSON della scena per la colonna origine (Note.content).
 * Array legacy `[…]` finché non ci sono immagini; envelope
 * `{ elements, files }` quando c'è almeno un file — parseScene li accetta
 * entrambi, così i canvas esistenti non cambiano formato.
 */
export function canvasSceneJson(ydoc: Y.Doc): string {
  return serializeScene(elementsFromDoc(ydoc), filesFromDoc(ydoc));
}

function serializeScene(
  elements: readonly CanvasElement[],
  files: Record<string, CanvasFileRef>,
): string {
  if (Object.keys(files).length === 0) return JSON.stringify(elements);
  return JSON.stringify({ elements, files });
}

export interface CanvasScene {
  elements: CanvasElement[];
  files: Record<string, CanvasFileRef>;
}

/** Parsa la proiezione: array legacy o envelope { elements, files }. */
export function parseScene(content: string | null | undefined): CanvasScene {
  const empty: CanvasScene = { elements: [], files: {} };
  if (!content) return empty;
  try {
    const parsed: unknown = JSON.parse(content);
    if (Array.isArray(parsed)) {
      return { elements: parsed.filter(isCanvasElement), files: {} };
    }
    if (typeof parsed === "object" && parsed !== null) {
      const obj = parsed as { elements?: unknown; files?: unknown };
      const elements = Array.isArray(obj.elements)
        ? obj.elements.filter(isCanvasElement)
        : [];
      const files: Record<string, CanvasFileRef> = {};
      if (typeof obj.files === "object" && obj.files !== null) {
        for (const [key, val] of Object.entries(obj.files)) {
          if (isCanvasFileRef(val)) files[key] = val;
        }
      }
      return { elements, files };
    }
    return empty;
  } catch {
    return empty;
  }
}

/**
 * Applica elementi alla Y.Map con regola LWW di Excalidraw: scrive solo se
 * `version` è maggiore, con tiebreak su `versionNonce` minore. Ritorna il
 * numero di write effettivi (0 = nessun cambiamento, utile per evitare
 * transazioni inutili nel client).
 */
export function applyElementsToMap(
  map: Y.Map<unknown>,
  elements: CanvasElement[],
): number {
  let writes = 0;
  for (const el of elements) {
    if (!el.id) continue;
    const existing = map.get(el.id);
    if (isCanvasElement(existing)) {
      if (
        el.version > existing.version ||
        (el.version === existing.version &&
          el.versionNonce < existing.versionNonce)
      ) {
        map.set(el.id, structuredClone(el));
        writes++;
      }
    } else {
      // Clone in scrittura: Excalidraw muta gli elementi IN PLACE durante
      // drag/resize/freedraw (bump di version sullo stesso oggetto). Salvare il
      // riferimento vivo renderebbe `existing` ed `el` lo stesso oggetto al
      // prossimo onChange: `el.version > existing.version` non scatterebbe mai
      // e le modifiche successive alla prima non verrebbero mai sincronizzate
      // (i disegni si perdevano al reload; il testo, committato come oggetto
      // nuovo, sopravviveva).
      map.set(el.id, structuredClone(el));
      writes++;
    }
  }
  return writes;
}
