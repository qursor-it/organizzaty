import type { CollabField } from "./registry";

/**
 * Contenuto della entry di audit `collab.edit`.
 *
 * Prima la entry registrava solo chi e su quale id: nel registro compariva
 * "Contenuto modificato · Nota clx8…" e per sapere quale nota, quale campo e
 * quanto fosse cambiato bisognava aprire l'entità. Qui si aggiungono le tre
 * informazioni che mancavano, tutte già disponibili in memoria a chi scrive
 * (nessuna query in più nel percorso caldo, vedi storeDocument):
 *
 *  - il **titolo** dell'entità, così il registro si legge senza aprire nulla;
 *  - il **campo** toccato, come chiave del diff: le note di un preventivo e le
 *    sue condizioni sono due documenti diversi e prima erano indistinguibili;
 *  - la **dimensione** prima e dopo, che dà la scala della modifica.
 *
 * La entry è coalescente (una per sessione di editing): le misure sono quelle
 * al primo salvataggio della sessione, cioè esattamente il momento a cui la
 * entry è datata.
 */

/** Unità di misura sensata per il tipo di contenuto. */
function misura(field: CollabField, quantità: number): string {
  if (field.kind === "canvas") {
    return `${quantità} element${quantità === 1 ? "o" : "i"}`;
  }
  if (field.kind === "sheet") {
    return `${quantità} cell${quantità === 1 ? "a" : "e"} compilat${quantità === 1 ? "a" : "e"}`;
  }
  return `${quantità} caratter${quantità === 1 ? "e" : "i"}`;
}

/** Valori sempre stringa: restano un oggetto JSON valido per Prisma. */
export interface CollabAuditPayload {
  before: Record<string, string>;
  after: Record<string, string>;
}

export function collabAuditPayload(
  field: CollabField,
  row: Record<string, unknown> | null,
  dimensioni: { prima: number; dopo: number },
): CollabAuditPayload {
  const titolo = field.labelColumn ? row?.[field.labelColumn] : null;
  // Il titolo sta in entrambi gli snapshot: non è una modifica, è il contesto
  // che rende leggibile la riga (vedi auditEntryTitle nella pagina audit).
  const contesto: Record<string, string> =
    typeof titolo === "string" && titolo.trim() ? { title: titolo.trim() } : {};

  return {
    before: { ...contesto, [field.column]: misura(field, dimensioni.prima) },
    after: { ...contesto, [field.column]: misura(field, dimensioni.dopo) },
  };
}
