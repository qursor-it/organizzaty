import { describe, it, expect } from "vitest";
import {
  auditEntryTitle,
  auditFieldLabel,
  diffAuditPayloads,
  formatAuditValue,
} from "./audit.diff";

/** Snapshot realistico: i service scrivono l'entità intera, non solo i campi toccati. */
const cliente = {
  id: "c_1",
  name: "ACME",
  vatNumber: "01234567890",
  status: "active",
  notes: null,
  createdAt: "2026-01-10T09:00:00.000Z",
  updatedAt: "2026-01-10T09:00:00.000Z",
};

describe("diffAuditPayloads — modifica", () => {
  it("su uno snapshot intero elenca solo i campi davvero cambiati", () => {
    const dopo = { ...cliente, name: "ACME Srl", updatedAt: "2026-02-01T11:30:00.000Z" };

    const changes = diffAuditPayloads(cliente, dopo);

    expect(changes.map((c) => c.field)).toEqual(["name", "updatedAt"]);
    expect(changes[0]).toEqual({
      field: "name",
      kind: "changed",
      before: "ACME",
      after: "ACME Srl",
    });
  });

  it("i campi tecnici finiscono in fondo, i campi di dominio restano in testa", () => {
    // Snapshot che elenca `updatedAt` per primo: senza riordino uscirebbe in
    // testa e le due modifiche che contano finirebbero sotto il rumore.
    const prima = {
      updatedAt: "2026-01-10T09:00:00.000Z",
      status: "active",
      name: "ACME",
    };
    const dopo = {
      updatedAt: "2026-02-01T11:30:00.000Z",
      status: "archived",
      name: "ACME Srl",
    };

    expect(diffAuditPayloads(prima, dopo).map((c) => c.field)).toEqual([
      "name",
      "status",
      "updatedAt",
    ]);
  });

  it("i campi di dominio sono in ordine alfabetico di etichetta, non di chiave", () => {
    // "Partita IVA" viene prima di "Stato" pur essendo `vatNumber`: l'ordine
    // che conta è quello che si legge. (Le chiavi arrivano comunque riordinate
    // da jsonb, quindi non c'è un ordine originale da preservare.)
    const prima = { status: "active", vatNumber: "111", name: "ACME" };
    const dopo = { status: "archived", vatNumber: "222", name: "ACME Srl" };

    expect(diffAuditPayloads(prima, dopo).map((c) => c.field)).toEqual([
      "name",
      "vatNumber",
      "status",
    ]);
  });

  it("nessuna differenza → nessuna riga", () => {
    expect(diffAuditPayloads(cliente, { ...cliente })).toEqual([]);
  });

  it("l'ordine delle chiavi in ingresso non conta", () => {
    const riordinato = Object.fromEntries(Object.entries(cliente).reverse());
    expect(diffAuditPayloads(cliente, riordinato)).toEqual([]);
  });

  it("l'esito non dipende da come il database ha riordinato le chiavi", () => {
    const dopo = { ...cliente, name: "ACME Srl", status: "archived" };
    const rimescolato = Object.fromEntries(Object.entries(dopo).reverse());

    expect(diffAuditPayloads(cliente, dopo)).toEqual(
      diffAuditPayloads(cliente, rimescolato),
    );
  });

  it("valorizzare un campo prima vuoto è 'added'", () => {
    const changes = diffAuditPayloads(cliente, { ...cliente, notes: "Cliente storico" });
    expect(changes).toEqual([
      { field: "notes", kind: "added", before: null, after: "Cliente storico" },
    ]);
  });

  it("azzerare un campo è 'removed'", () => {
    const prima = { ...cliente, notes: "Da richiamare" };
    const changes = diffAuditPayloads(prima, { ...cliente, notes: null });
    expect(changes).toEqual([
      { field: "notes", kind: "removed", before: "Da richiamare", after: null },
    ]);
  });

  it("chiave assente e chiave a null sono la stessa cosa (niente righe '— → —')", () => {
    const senzaNote = { ...cliente };
    delete (senzaNote as { notes?: unknown }).notes;
    expect(diffAuditPayloads(senzaNote, cliente)).toEqual([]);
    expect(diffAuditPayloads(cliente, senzaNote)).toEqual([]);
  });

  it("una chiave nuova che non esisteva prima compare come aggiunta", () => {
    const changes = diffAuditPayloads(cliente, { ...cliente, tags: ["vip"] });
    expect(changes).toEqual([
      { field: "tags", kind: "added", before: null, after: ["vip"] },
    ]);
  });

  it("una chiave sparita compare come rimossa", () => {
    const prima = { ...cliente, legacyCode: "OLD-1" };
    const changes = diffAuditPayloads(prima, cliente);
    expect(changes).toEqual([
      { field: "legacyCode", kind: "removed", before: "OLD-1", after: null },
    ]);
  });
});

describe("diffAuditPayloads — creazione e cancellazione", () => {
  it("creazione (before assente): tutto lo snapshot è 'added'", () => {
    const changes = diffAuditPayloads(null, { name: "ACME", status: "active" });
    expect(changes).toEqual([
      { field: "name", kind: "added", before: null, after: "ACME" },
      { field: "status", kind: "added", before: null, after: "active" },
    ]);
  });

  it("cancellazione (after assente): tutto lo snapshot è 'removed'", () => {
    const changes = diffAuditPayloads({ name: "ACME" }, null);
    expect(changes).toEqual([
      { field: "name", kind: "removed", before: "ACME", after: null },
    ]);
  });

  it("entry senza payload (finanza personale) non produce righe", () => {
    expect(diffAuditPayloads(null, null)).toEqual([]);
    expect(diffAuditPayloads(undefined, undefined)).toEqual([]);
  });
});

describe("diffAuditPayloads — valori annidati", () => {
  it("oggetti annidati identici non producono differenze", () => {
    const a = { totals: { net: 100, vat: 22 } };
    const b = { totals: { vat: 22, net: 100 } };
    expect(diffAuditPayloads(a, b)).toEqual([]);
  });

  it("un oggetto annidato diverso è una sola riga", () => {
    const changes = diffAuditPayloads(
      { totals: { net: 100, vat: 22 } },
      { totals: { net: 120, vat: 26.4 } },
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].field).toBe("totals");
  });

  it("array uguali non producono differenze, array diversi sì", () => {
    expect(diffAuditPayloads({ tags: ["a", "b"] }, { tags: ["a", "b"] })).toEqual([]);
    expect(diffAuditPayloads({ tags: ["a", "b"] }, { tags: ["b", "a"] })).toHaveLength(1);
    expect(diffAuditPayloads({ tags: ["a"] }, { tags: ["a", "b"] })).toHaveLength(1);
  });

  it("array e oggetto con le stesse chiavi non sono equivalenti", () => {
    expect(diffAuditPayloads({ v: ["x"] }, { v: { 0: "x" } })).toHaveLength(1);
  });

  it("payload non strutturato: una riga sola, senza inventare campi", () => {
    const changes = diffAuditPayloads("prima", "dopo");
    expect(changes).toEqual([
      { field: "valore", kind: "changed", before: "prima", after: "dopo" },
    ]);
  });

  it("payload non strutturato identico non produce righe", () => {
    expect(diffAuditPayloads("uguale", "uguale")).toEqual([]);
  });

  it("tipi diversi (numero vs stringa) sono una differenza", () => {
    expect(diffAuditPayloads({ total: 100 }, { total: "100" })).toHaveLength(1);
  });
});

describe("auditFieldLabel", () => {
  it("dizionario, camelCase, underscore e lettera singola", () => {
    const casi: [string, string][] = [
      // Dizionario: due voci diverse, non solo per fiducia nella mappa statica.
      ["vatNumber", "Partita IVA"],
      ["unitPrice", "Prezzo unitario"],
      // Non tradotto: derivato dal nome del campo.
      ["expectedCloseDate", "Expected close date"], // spezza il camelCase
      ["from_account_id", "From account id"], // normalizza underscore e punti
      ["x", "X"], // una sola lettera non deve rompere lo spacing
    ];
    for (const [campo, atteso] of casi) {
      expect(auditFieldLabel(campo), campo).toBe(atteso);
    }
  });
});

describe("formatAuditValue", () => {
  it("vuoti, booleani, zero, date ISO, stringhe e strutture: un caso per ramo", () => {
    const casi: [unknown, string][] = [
      // Vuoti e assenti: tre modi di essere "niente", stesso trattino.
      [null, "—"],
      [undefined, "—"],
      ["", "—"],
      // Booleani: entrambi i rami del ternario Sì/No.
      [true, "Sì"],
      [false, "No"],
      // Lo zero non va scambiato per vuoto.
      [0, "0"],
      // Date ISO: con orario (fuso Roma, 09:00 UTC = 11:00 a Roma in luglio)...
      ["2026-07-10T09:00:00.000Z", "10/07/2026, 11:00"],
      // ...e senza orario (resta il giorno indicato, senza slittare).
      ["2026-01-01", "01/01/2026"],
      // Una stringa qualunque resta invariata...
      ["bonifico SEPA", "bonifico SEPA"],
      // ...anche una che ha la FORMA di una data ma non lo è: isValidDate la scarta.
      ["9999-99-99T99:99", "9999-99-99T99:99"],
      // Oggetti e array: stessa via (JSON compatto), forme di output diverse.
      [{ net: 100 }, '{"net":100}'],
      [["a", "b"], '["a","b"]'],
    ];
    for (const [valore, atteso] of casi) {
      expect(formatAuditValue(valore), JSON.stringify(valore)).toBe(atteso);
    }
  });
});

describe("auditEntryTitle", () => {
  // Le 5 famiglie di entità, una per ciascuno dei TITLE_FIELDS "primari" (in
  // ordine di priorità: number > name > title > reason > description). Dove
  // il ramo lo prevede, il payload include anche il campo meno prioritario
  // che l'entità NON deve usare (es. la fattura ha anche `name`), così la
  // riga verifica la priorità e non solo l'estrazione.
  it("ogni famiglia di entità è riconosciuta dal suo campo primario", () => {
    const casi: [string, Record<string, unknown>, string][] = [
      ["fattura", { number: "2026/0042", name: "ACME" }, "2026/0042"],
      ["cliente", { name: "ACME Srl" }, "ACME Srl"],
      ["task", { title: "Rifare la home" }, "Rifare la home"],
      ["movimento", { reason: "Incasso fattura" }, "Incasso fattura"],
      [
        "spesa",
        { description: "Licenza Figma annuale", supplierName: "Figma Inc." },
        "Licenza Figma annuale",
      ],
    ];
    for (const [entita, after, atteso] of casi) {
      expect(auditEntryTitle({ before: null, after }), entita).toBe(atteso);
    }
  });

  it("senza descrizione il fornitore è meglio di niente", () => {
    expect(auditEntryTitle({ before: null, after: { supplierName: "Figma Inc." } })).toBe(
      "Figma Inc.",
    );
  });

  it("su una cancellazione il nome sta solo nello snapshot iniziale", () => {
    expect(auditEntryTitle({ before: { name: "Vecchio cliente" }, after: null })).toBe(
      "Vecchio cliente",
    );
  });

  it("lo stato finale ha la precedenza su quello iniziale", () => {
    expect(
      auditEntryTitle({ before: { name: "ACME" }, after: { name: "ACME Srl" } }),
    ).toBe("ACME Srl");
  });

  it("senza payload non inventa un nome", () => {
    expect(auditEntryTitle({ before: null, after: null })).toBeNull();
    expect(auditEntryTitle({ before: null, after: { status: "paid" } })).toBeNull();
  });

  it("ignora i valori vuoti e quelli non testuali", () => {
    expect(auditEntryTitle({ before: null, after: { name: "   ", title: "Vero" } })).toBe(
      "Vero",
    );
    expect(auditEntryTitle({ before: null, after: { name: 42, title: "Vero" } })).toBe("Vero");
  });
});
