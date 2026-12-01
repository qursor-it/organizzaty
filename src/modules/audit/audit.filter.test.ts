import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

// File separato dal principale: qui il repository è mockato per ispezionare
// l'elenco di entity escluse passato a `list`, senza interferire con i test di
// scrittura (recordAudit/writeAuditLog) che usano un client finto.
vi.mock("./audit.repository");

import * as auditRepo from "./audit.repository";
import { PermissionDeniedError } from "@/lib/errors";
import { getAuditStats, listAuditLogs } from "./audit.service";

const emptyPage = { items: [], total: 0, page: 1, pageSize: 20 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auditRepo.list).mockResolvedValue(emptyPage);
});

/** Secondo argomento (excludedEntityTypes) passato a auditRepo.list. */
function excludedArg(): string[] | undefined {
  return vi.mocked(auditRepo.list).mock.calls[0]?.[1];
}

describe("listAuditLogs — filtro economico per modulo", () => {
  it("owner: nessuna esclusione (bypassa tutti i moduli)", async () => {
    await listAuditLogs({ id: "o1", role: Role.owner, isActive: true }, {});
    expect(excludedArg()).toEqual([]);
  });

  it("admin: nessuna esclusione (ha lettura sui moduli economici)", async () => {
    await listAuditLogs({ id: "a1", role: Role.admin, isActive: true }, {});
    expect(excludedArg()).toEqual([]);
  });

  it("member con audit:read ma moduli economici negati: esclude le entity economiche", async () => {
    const restricted: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: {
        audit: "read",
        money: "none",
        invoices: "none",
        payments: "none",
        quotes: "none",
      },
    };
    await listAuditLogs(restricted, {});
    // Anche i nomi storici (scritti dal sidecar collaborativo) sono esclusi.
    expect(excludedArg()).toEqual([
      "MoneyAccount",
      "MoneyMovement",
      "Invoice",
      "invoice",
      "Payment",
      "Quote",
      "quote",
    ]);
  });

  it("member con audit:read e lettura sui preventivi: Quote NON è escluso", async () => {
    const restricted: AuthUser = {
      id: "m2",
      role: Role.member,
      isActive: true,
      moduleAccess: {
        audit: "read",
        money: "none",
        invoices: "none",
        payments: "none",
        quotes: "read",
      },
    };
    await listAuditLogs(restricted, {});
    expect(excludedArg()).not.toContain("Quote");
    expect(excludedArg()).toContain("MoneyMovement");
  });
});

/** Primo argomento (query tradotta) passato a auditRepo.list. */
function queryArg() {
  return vi.mocked(auditRepo.list).mock.calls[0]?.[0];
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("listAuditLogs — ricerca libera tradotta in chiavi tecniche", () => {
  // Ogni riga copre un ramo distinto di `buildAuditRepoQuery`/`keysMatchingLabel`:
  // nessuna è una semplice variante di valore di un'altra (vedi i commenti).
  it("ogni ramo dell'espansione, in un giro solo", async () => {
    const casi: [string, string | undefined, (q: ReturnType<typeof queryArg>) => void][] = [
    [
      // Espansione riuscita, via AUDIT_ACTION_LABELS.
      "una parola dell'etichetta trova le azioni corrispondenti",
      "movimento",
      (q) =>
        expect(q?.searchActions).toEqual([
          "money_movement.created",
          "money_movement.updated",
          "money_movement.deleted",
        ]),
    ],
    [
      // Espansione riuscita, via AUDIT_ENTITY_LABELS: unico caso che copre
      // searchEntityTypes, non ridondante col precedente.
      "trova anche i tipi di entità per etichetta italiana",
      "conto",
      (q) => {
        expect(q?.searchEntityTypes).toContain("MoneyAccount");
        expect(q?.searchActions).toContain("money_account.created");
      },
    ],
    [
      // Il matching è case-insensitive (.toLowerCase() su needle e label).
      "è insensibile alle maiuscole",
      "FATTURA",
      (q) => expect(q?.searchActions).toContain("invoice.created"),
    ],
    [
      // Termine di lunghezza valida ma senza corrispondenza: nessuna espansione,
      // ma il testo resta per la ricerca letterale su id/azione/autore.
      "un termine che non è nessuna etichetta non espande nulla",
      "clm7x9",
      (q) => {
        expect(q?.searchActions).toEqual([]);
        expect(q?.searchEntityTypes).toEqual([]);
        expect(q?.search).toBe("clm7x9");
      },
    ],
    [
      // Guardia MIN_LABEL_SEARCH: ramo diverso dal caso precedente (qui
      // l'espansione non viene nemmeno tentata, non solo non trova nulla).
      "una singola lettera non espande (matcherebbe quasi tutte le etichette)",
      "a",
      (q) => {
        expect(q?.searchActions).toEqual([]);
        expect(q?.searchEntityTypes).toEqual([]);
      },
    ],
    [
      // Nessun parametro di ricerca: `searchActions`/`searchEntityTypes` sono
      // undefined (non []), altrimenti il repository escluderebbe tutto.
      "senza ricerca non passa liste di chiavi",
      undefined,
      (q) => {
        expect(q?.searchActions).toBeUndefined();
        expect(q?.searchEntityTypes).toBeUndefined();
      },
    ],
    [
      // Stesso esito del caso precedente ma passando dal .trim(): se venisse
      // rimosso, " " (3 spazi) supererebbe MIN_LABEL_SEARCH e produrrebbe [].
      "una ricerca di soli spazi equivale a nessuna ricerca",
      "   ",
      (q) => {
        expect(q?.search).toBeUndefined();
        expect(q?.searchActions).toBeUndefined();
      },
    ],
    ];
    for (const [titolo, search, verifica] of casi) {
      vi.mocked(auditRepo.list).mockClear();
      await listAuditLogs(owner, search === undefined ? {} : { search });
      try {
        verifica(queryArg());
      } catch (error) {
        throw new Error(`caso "${titolo}": ${String(error)}`, { cause: error });
      }
    }
  });
});

describe("listAuditLogs — nomi storici delle entità", () => {
  it("filtrare un'entità copre anche il nome usato dal sidecar collaborativo", async () => {
    await listAuditLogs(owner, { entityType: "Quote" });
    expect(queryArg()?.entityTypes).toEqual(["Quote", "quote"]);
  });

  it("un'entità senza nomi storici resta sola", async () => {
    await listAuditLogs(owner, { entityType: "MoneyMovement" });
    expect(queryArg()?.entityTypes).toEqual(["MoneyMovement"]);
  });

  it("senza filtro entità non si passa nessuna lista", async () => {
    await listAuditLogs(owner, {});
    expect(queryArg()?.entityTypes).toBeUndefined();
  });
});

describe("listAuditLogs — intervallo di date", () => {
  // Stesso confine (mezzanotte a Roma → UTC), due stagioni: l'offset non è
  // hardcoded, cambia con l'ora legale/solare.
  it("un giorno secco copre la giornata italiana, in entrambe le stagioni dell'offset", async () => {
    const casi = [
      // Estate: Roma è UTC+2.
      ["2026-08-18", "2026-08-18", "2026-08-17T22:00:00.000Z", "2026-08-18T21:59:59.999Z"],
      // Inverno: l'offset cambia (UTC+1) — non deve essere hardcoded.
      ["2026-01-15", undefined, "2026-01-14T23:00:00.000Z", undefined],
    ] as const;
    for (const [from, to, atteseDa, atteseA] of casi) {
      vi.mocked(auditRepo.list).mockClear();
      await listAuditLogs(owner, to ? { from, to } : { from });
      expect(queryArg()?.from?.toISOString(), from).toBe(atteseDa);
      if (atteseA) expect(queryArg()?.to?.toISOString(), from).toBe(atteseA);
    }
  });

  it("un intervallo rovesciato è un errore di validazione", async () => {
    await expect(
      listAuditLogs(owner, { from: "2026-08-18", to: "2026-08-01" }),
    ).rejects.toThrow();
  });
});

describe("getAuditStats", () => {
  const stats = { total: 0, today: 0, last7Days: 0, actors: 0 };

  beforeEach(() => {
    vi.mocked(auditRepo.stats).mockResolvedValue(stats);
  });

  it("richiede il permesso di lettura come l'elenco", async () => {
    const senzaAudit: AuthUser = {
      id: "m9",
      role: Role.member,
      isActive: true,
      moduleAccess: { audit: "none" },
    };

    await expect(getAuditStats(senzaAudit, {})).rejects.toThrow(PermissionDeniedError);
  });

  it("le soglie sono confini di giornata a Roma, non finestre di 24/168 ore", async () => {
    // Le 08:30 italiane del 18 agosto 2026 (06:30 UTC).
    await getAuditStats(owner, {}, new Date("2026-08-18T06:30:00.000Z"));

    const since = vi.mocked(auditRepo.stats).mock.calls[0][2];
    expect(since.today.toISOString()).toBe("2026-08-17T22:00:00.000Z");
    // "Ultimi 7 giorni" = oggi più i 6 precedenti, quindi dal 12 agosto.
    expect(since.week.toISOString()).toBe("2026-08-11T22:00:00.000Z");
  });

  it("applica gli stessi filtri e le stesse esclusioni dell'elenco", async () => {
    const restricted: AuthUser = {
      id: "m1",
      role: Role.member,
      isActive: true,
      moduleAccess: { audit: "read", money: "none" },
    };

    await getAuditStats(restricted, { search: "movimento" });

    const [query, excluded] = vi.mocked(auditRepo.stats).mock.calls[0];
    expect(query.searchActions).toContain("money_movement.created");
    expect(excluded).toContain("MoneyMovement");
  });
});
