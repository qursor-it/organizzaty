import "dotenv/config";
import pg from "pg";

const { Client } = pg;

/**
 * GC per righe CollabDoc orfane (Fase 5, hardening editing collaborativo).
 *
 * Un CollabDoc (`name` = docName, es. "note:abc123" o "task:abc123:description")
 * resta autonomo dalla riga origine per design (vedi prisma/schema.prisma,
 * modello CollabDoc): un soft delete (`deletedAt`) sull'entità NON tocca il
 * suo CollabDoc, così se l'entità viene ripristinata (undelete admin) la
 * cronologia Yjs/lo stato collaborativo restano intatti. Questo significa
 * che un CollabDoc "orfano" (entità cancellata definitivamente/hard-delete
 * fuori standard, oppure soft-eliminata da tempo e mai ripristinata) è
 * innocuo: occupa solo qualche riga di storage, non è un problema di
 * correttezza né di sicurezza.
 *
 * Per questo la pulizia è VOLONTARIA e non automatica: nessun cron, nessun
 * hook. Questo script va lanciato manualmente quando si vuole liberare
 * spazio. Di default gira in DRY-RUN (logga soltanto cosa cancellerebbe);
 * cancella per davvero solo con COLLAB_GC_APPLY=true esplicito, stesso
 * pattern di guardia usato da HUB_SEED_ADMIN_DEV in scripts/seed-admin.mjs.
 *
 * Uso:
 *   node scripts/collab-gc.mjs                  # dry-run (default)
 *   COLLAB_GC_APPLY=true node scripts/collab-gc.mjs   # cancella gli orfani trovati
 */

const shouldApply = process.env.COLLAB_GC_APPLY === "true";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

/**
 * Id in stile cuid: prefisso lowercase alfanumerico, lunghezza tipica ~25.
 * Deve restare in sync con ID_PATTERN in src/lib/collab/registry.ts.
 */
const ID_PATTERN = /^[a-z0-9]{20,40}$/i;

/**
 * Mappa entità del docName (vedi COLLAB_FIELD_REGISTRY in
 * src/lib/collab/registry.ts, campo `entity`) → nome tabella SQL della riga
 * genitore. Inline invece di importare registry.ts: questo script gira come
 * Node puro (nessun bundler/transpiler TS), stesso approccio già usato da
 * scripts/seed-admin.mjs (query pg dirette, niente Prisma Client). Il nome
 * tabella coincide col nome del model Prisma (nessun @@map in schema.prisma
 * per questi modelli) — mantenere allineato se il registro cambia.
 */
const ENTITY_TABLE = {
  note: "Note",
  task: "Task",
  project: "Project",
  client: "Client",
  lead: "Lead",
  quote: "Quote",
  invoice: "Invoice",
  communication: "Communication",
  expense: "Expense",
  fixedCost: "FixedCost",
  recurringIncome: "RecurringIncome",
};

/**
 * Parsing minimale di un docName, sufficiente per la GC: replica solo la
 * validazione strutturale di `parseDocName` (segmenti, pattern id, entità
 * nota) — non serve qui distinguere i singoli `field` del registro, basta
 * la tabella genitore. Un docName non riconosciuto NON viene mai trattato
 * come orfano: viene solo segnalato e saltato (mai cancellare ciò che non
 * si capisce).
 */
function parseDocNameForGc(name) {
  if (!name) return null;
  const parts = name.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;

  const [entity, id] = parts;
  if (!entity || !id) return null;
  if (!ID_PATTERN.test(id)) return null;

  const table = ENTITY_TABLE[entity];
  if (!table) return null;

  return { entity, id, table };
}

const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  const { rows: docs } = await client.query('select "name", "updatedAt" from "CollabDoc" order by "name"');

  const orphans = [];
  const unknown = [];

  for (const doc of docs) {
    const parsed = parseDocNameForGc(doc.name);
    if (!parsed) {
      unknown.push(doc.name);
      continue;
    }

    const { rows: parentRows } = await client.query(
      `select "deletedAt" from "${parsed.table}" where id = $1`,
      [parsed.id],
    );
    const parent = parentRows[0];

    if (!parent) {
      orphans.push({ name: doc.name, reason: "entità genitore inesistente" });
    } else if (parent.deletedAt) {
      orphans.push({ name: doc.name, reason: "entità genitore soft-eliminata" });
    }
  }

  console.log(`CollabDoc totali: ${docs.length}`);
  if (unknown.length > 0) {
    console.log(`docName non riconosciuti (saltati, mai cancellati): ${unknown.length}`);
    for (const name of unknown) console.log(`  - ${name}`);
  }
  console.log(`Orfani trovati: ${orphans.length}`);
  for (const orphan of orphans) console.log(`  - ${orphan.name} (${orphan.reason})`);

  if (orphans.length === 0) {
    console.log("Niente da fare.");
  } else if (!shouldApply) {
    console.log(
      `DRY RUN: cancellerei ${orphans.length} riga/e CollabDoc orfane. Rilancia con COLLAB_GC_APPLY=true per applicare.`,
    );
  } else {
    const names = orphans.map((o) => o.name);
    const { rowCount } = await client.query('delete from "CollabDoc" where name = any($1::text[])', [names]);
    console.log(`Cancellate ${rowCount} riga/e CollabDoc orfane.`);
  }
} finally {
  await client.end();
}
