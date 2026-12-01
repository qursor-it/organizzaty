/**
 * Legge un campo "collaborativo" (notes/content/description/terms/body, ecc.)
 * da una FormData SOLO se il form lo porta davvero.
 *
 * In modalità collaborativa (WebSocket sincronizzato, vedi CollabEditor) il
 * `RichField`/`CollabEditor` NON renderizza alcun hidden input per il campo:
 * il sidecar Hocuspocus persiste il contenuto in autonomia, e la Server
 * Action di modifica non deve leggerlo/scriverlo, altrimenti sovrascriverebbe
 * la colonna DB con un valore stantio (quello con cui la pagina è stata
 * renderizzata, non l'ultimo salvato dal sidecar).
 *
 * Quando invece il sidecar/WS non è raggiungibile, CollabEditor degrada a un
 * editor "classico" (fallback, vedi FallbackEditor in collab-editor.tsx) che
 * RENDE un hidden input col nome atteso: in quel caso (e in modalità
 * "create", che usa sempre l'editor classico) il campo arriva col form e va
 * scritto normalmente.
 *
 * `FormData.get()` ritorna `null` quando il campo non esiste affatto nel
 * form (diverso da "" che significa "presente ma vuoto") — è questa la
 * distinzione che permette di capire se siamo in modalità collaborativa
 * (campo assente → `undefined`, Prisma lo ignora) o fallback/create (campo
 * presente, anche vuoto → stringa reale, va scritto).
 */
export function readCollabField(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return value === null ? undefined : String(value);
}
