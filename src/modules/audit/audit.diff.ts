import { formatRome, isValidDate } from "@/lib/datetime";

/**
 * Confronto leggibile fra gli snapshot `before`/`after` di una entry di audit.
 *
 * Prima la UI mostrava il JSON grezzo dei due snapshot: per capire cosa fosse
 * cambiato in una fattura bisognava confrontare a occhio due blocchi da venti
 * righe identiche tranne una. Qui il confronto viene fatto una volta sola e
 * restituisce solo i campi che differiscono davvero.
 */

export type AuditChangeKind = "added" | "removed" | "changed";

export interface AuditFieldChange {
  field: string;
  kind: AuditChangeKind;
  before: unknown;
  after: unknown;
}

/** Campi tecnici: utili in coda, non in testa (cambiano a ogni scrittura). */
const TECHNICAL_FIELDS = new Set([
  "id",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "createdById",
  "updatedById",
  "deletedById",
]);

/**
 * Nomi di campo tradotti. Non serve coprirli tutti: quelli che mancano
 * passano da `auditFieldLabel`, che li rende comunque leggibili. Qui stanno i
 * campi che compaiono più spesso negli snapshot delle entità sotto audit.
 */
const FIELD_LABELS: Record<string, string> = {
  acceptedAt: "Accettato il",
  amount: "Importo",
  body: "Testo",
  category: "Categoria",
  categoryId: "Categoria",
  clientId: "Cliente",
  createdAt: "Creato il",
  createdById: "Creato da",
  content: "Contenuto",
  currency: "Valuta",
  deletedAt: "Eliminato il",
  description: "Descrizione",
  discountAmount: "Sconto",
  dueDate: "Scadenza",
  email: "Email",
  endDate: "Data fine",
  expenseDate: "Data spesa",
  expiresAt: "Scade il",
  frequency: "Frequenza",
  fromAccountId: "Conto di partenza",
  id: "ID",
  initialBalance: "Saldo iniziale",
  invoiceId: "Fattura",
  isActive: "Attivo",
  issueDate: "Data emissione",
  lines: "Righe",
  method: "Metodo",
  movementDate: "Data movimento",
  name: "Nome",
  notes: "Note",
  number: "Numero",
  operatorName: "Operatore",
  ownerUserId: "Intestatario",
  paidAmount: "Importo pagato",
  paymentDate: "Data pagamento",
  phone: "Telefono",
  priority: "Priorità",
  projectId: "Progetto",
  quantity: "Quantità",
  reason: "Causale",
  receivedAt: "Ricevuto il",
  rejectedAt: "Rifiutato il",
  revokedAt: "Revocato il",
  role: "Ruolo",
  startDate: "Data inizio",
  status: "Stato",
  subtotalAmount: "Imponibile",
  supplierName: "Fornitore",
  taxAmount: "Imposta",
  taxRate: "Aliquota",
  terms: "Condizioni",
  title: "Titolo",
  toAccountId: "Conto di arrivo",
  total: "Totale",
  totalAmount: "Totale",
  type: "Tipo",
  unitPrice: "Prezzo unitario",
  updatedAt: "Aggiornato il",
  updatedById: "Aggiornato da",
  userId: "Utente",
  validUntil: "Valido fino al",
  vatNumber: "Partita IVA",
  website: "Sito web",
};

/** Etichetta di un campo: dizionario, altrimenti camelCase → "Parole staccate". */
export function auditFieldLabel(field: string): string {
  const known = FIELD_LABELS[field];
  if (known) return known;
  const spaced = field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.]/g, " ")
    // Minuscolo dopo la prima parola: "Expected close date" si legge come una
    // frase, "Expected Close Date" come un titolo di colonna inglese.
    .toLowerCase()
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Confronto strutturale indipendente dall'ordine delle chiavi. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // `null` e chiave assente sono la stessa cosa: uno snapshot che omette un
  // campo e uno che lo scrive a null non rappresentano una modifica, e
  // segnalarli produrrebbe righe "— → —" su ogni entry.
  if (isEmpty(a) && isEmpty(b)) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameValue(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const chiavi = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...chiavi].every((k) => sameValue(a[k], b[k]));
  }
  return false;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined;
}

function kindOf(before: unknown, after: unknown): AuditChangeKind {
  if (isEmpty(before)) return "added";
  if (isEmpty(after)) return "removed";
  return "changed";
}

/**
 * Campi che differiscono fra i due snapshot. Su una creazione (`before`
 * assente) elenca tutto ciò che è stato scritto, su una cancellazione tutto
 * ciò che è stato perso.
 */
export function diffAuditPayloads(before: unknown, after: unknown): AuditFieldChange[] {
  if (!isPlainObject(before) && !isPlainObject(after)) {
    // Payload non strutturato (o entrambi assenti): niente da confrontare per campo.
    if (isEmpty(before) && isEmpty(after)) return [];
    if (sameValue(before, after)) return [];
    return [{ field: "valore", kind: kindOf(before, after), before, after }];
  }

  const primaObj = isPlainObject(before) ? before : {};
  const dopoObj = isPlainObject(after) ? after : {};
  const chiavi = [...new Set([...Object.keys(dopoObj), ...Object.keys(primaObj)])];

  return (
    chiavi
      .filter((k) => !sameValue(primaObj[k], dopoObj[k]))
      .map((field) => ({
        field,
        kind: kindOf(primaObj[field], dopoObj[field]),
        before: primaObj[field] ?? null,
        after: dopoObj[field] ?? null,
      }))
      // Tecnici in fondo, il resto in ordine alfabetico di etichetta. Non si
      // può conservare l'ordine con cui il service ha scritto lo snapshot:
      // Postgres salva i payload in `jsonb`, che riordina le chiavi per
      // lunghezza e poi alfabeticamente. Meglio un ordine dichiarato e
      // prevedibile che quello arbitrario restituito dal database.
      .sort(
        (a, b) =>
          Number(TECHNICAL_FIELDS.has(a.field)) - Number(TECHNICAL_FIELDS.has(b.field)) ||
          auditFieldLabel(a.field).localeCompare(auditFieldLabel(b.field), "it"),
      )
  );
}

/**
 * Campi che, in uno snapshot, portano il nome con cui una persona chiama
 * l'entità. L'ordine è quello di specificità: una fattura si riconosce dal
 * numero, un cliente dal nome, un task dal titolo, un movimento dalla causale,
 * una spesa dalla descrizione. `supplierName` viene per ultimo: è il fornitore,
 * non la spesa — "Licenza Figma annuale" dice cosa è stato speso, "Figma Inc."
 * solo a chi.
 */
const TITLE_FIELDS = ["number", "name", "title", "reason", "description", "supplierName"];

/**
 * Nome leggibile dell'entità toccata, ricavato dallo snapshot già registrato.
 * Nessuna query in più: il titolo è dentro il payload che l'audit salva da
 * sempre, mancava solo qualcuno che lo leggesse. Senza, il registro mostra
 * "Cliente clx8k2…" e per sapere quale cliente bisogna aprire la entry.
 */
export function auditEntryTitle(entry: { before: unknown; after: unknown }): string | null {
  for (const snapshot of [entry.after, entry.before]) {
    if (!isPlainObject(snapshot)) continue;
    for (const campo of TITLE_FIELDS) {
      const valore = snapshot[campo];
      if (typeof valore === "string" && valore.trim()) return valore.trim();
    }
  }
  return null;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valore di un campo reso leggibile: le date JSON tornano in formato italiano
 * (fuso Roma), i booleani in Sì/No, gli oggetti in JSON compatto.
 */
export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sì" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (ISO_DATETIME.test(value)) {
      const d = new Date(value);
      if (isValidDate(d)) {
        return formatRome(d, {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
      }
    }
    if (ISO_DATE.test(value)) {
      const d = new Date(`${value}T00:00:00Z`);
      if (isValidDate(d)) {
        return formatRome(d, { day: "2-digit", month: "2-digit", year: "numeric" }, "UTC");
      }
    }
    return value;
  }
  return JSON.stringify(value);
}
