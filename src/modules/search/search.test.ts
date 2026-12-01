import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./search.repository");

import * as searchRepo from "./search.repository";
import { searchAll, type SearchResults } from "./search.service";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(searchRepo.searchClients).mockResolvedValue([
    { id: "c1", label: "ACME" },
  ]);
  vi.mocked(searchRepo.searchLeads).mockResolvedValue([]);
  vi.mocked(searchRepo.searchProjects).mockResolvedValue([]);
  vi.mocked(searchRepo.searchQuotes).mockResolvedValue([
    { id: "q1", label: "PRV-2026-001" },
  ]);
  vi.mocked(searchRepo.searchInvoices).mockResolvedValue([
    { id: "i1", label: "MR-2025-001" },
  ]);
  vi.mocked(searchRepo.searchCommunications).mockResolvedValue([
    { id: "c1", label: "Preventivo sito", sublabel: "ACME" },
  ]);
});

describe("searchAll", () => {
  it("query troppo corta → risultati vuoti, nessuna query", async () => {
    const res = await searchAll(owner, "a");
    expect(res.clients).toHaveLength(0);
    expect(searchRepo.searchClients).not.toHaveBeenCalled();
  });

  it("owner riceve anche risultati economici", async () => {
    const res = await searchAll(owner, "acme");
    expect(res.clients).toHaveLength(1);
    expect(res.quotes).toHaveLength(1);
    expect(res.invoices).toHaveLength(1);
  });

  it("member riceve i preventivi (default member = read su quotes), non le fatture (default = none)", async () => {
    const res = await searchAll(member, "acme");
    expect(res.clients).toHaveLength(1);
    expect(res.quotes).toHaveLength(1);
    expect(res.invoices).toHaveLength(0);
    expect(searchRepo.searchQuotes).toHaveBeenCalled();
    expect(searchRepo.searchInvoices).not.toHaveBeenCalled();
  });

  it("le comunicazioni sono incluse per chi ha almeno lettura sul modulo", async () => {
    const ownerRes = await searchAll(owner, "preventivo");
    const memberRes = await searchAll(member, "preventivo");
    expect(ownerRes.communications).toHaveLength(1);
    expect(memberRes.communications).toHaveLength(1);
  });

  it("clampa il limit fuori scala (anti-exhaustion) invece di passarlo grezzo", async () => {
    await searchAll(owner, "acme", 1_000_000);
    expect(searchRepo.searchClients).toHaveBeenCalledWith("acme", 50);
  });

  it("limit non valido → default 5", async () => {
    await searchAll(owner, "acme", Number.NaN);
    expect(searchRepo.searchClients).toHaveBeenCalledWith("acme", 5);
  });

  it("senza lettura sui preventivi il facet quotes sparisce (nessuna query)", async () => {
    const noQuotes: AuthUser = {
      id: "r2",
      role: Role.member,
      isActive: true,
      moduleAccess: { quotes: "none" },
    };
    const res = await searchAll(noQuotes, "acme");
    expect(res.quotes).toHaveLength(0);
    expect(searchRepo.searchQuotes).not.toHaveBeenCalled();
    // gli altri facet leggibili restano intatti
    expect(res.clients).toHaveLength(1);
  });

  it("utente senza lettura su clients/leads/projects/communications non riceve quei facet", async () => {
    const restricted: AuthUser = {
      id: "r1",
      role: Role.member,
      isActive: true,
      moduleAccess: {
        clients: "none",
        leads: "none",
        projects: "none",
        communications: "none",
      },
    };
    const res = await searchAll(restricted, "acme");
    expect(res.clients).toHaveLength(0);
    expect(res.leads).toHaveLength(0);
    expect(res.projects).toHaveLength(0);
    expect(res.communications).toHaveLength(0);
    expect(searchRepo.searchClients).not.toHaveBeenCalled();
    expect(searchRepo.searchLeads).not.toHaveBeenCalled();
    expect(searchRepo.searchProjects).not.toHaveBeenCalled();
    expect(searchRepo.searchCommunications).not.toHaveBeenCalled();
  });
});

describe("resilienza: una fonte rotta non abbatte la ricerca", () => {
  it("un facet che fallisce degrada a nessun risultato, gli altri rispondono", async () => {
    // Caso reale: "searchVector" assente su un DB non ancora migrato.
    vi.mocked(searchRepo.searchCommunications).mockRejectedValue(
      new Error("column searchVector does not exist"),
    );
    const res = await searchAll(owner, "acme");
    expect(res.communications).toEqual([]);
    expect(res.clients).toHaveLength(1);
    expect(res.quotes).toHaveLength(1);
  });

  it("più fonti rotte contemporaneamente: la ricerca risponde comunque", async () => {
    vi.mocked(searchRepo.searchClients).mockRejectedValue(new Error("boom"));
    vi.mocked(searchRepo.searchInvoices).mockRejectedValue(new Error("boom"));
    const res = await searchAll(owner, "acme");
    expect(res.clients).toEqual([]);
    expect(res.invoices).toEqual([]);
    expect(res.quotes).toHaveLength(1);
  });

  it("utente disattivato: nessuna ricerca", async () => {
    await expect(
      searchAll({ ...owner, isActive: false }, "acme"),
    ).rejects.toThrow();
    expect(searchRepo.searchClients).not.toHaveBeenCalled();
  });

  it("query di soli spazi equivale a query vuota", async () => {
    const res = await searchAll(owner, "     ");
    expect(res.clients).toHaveLength(0);
    expect(searchRepo.searchClients).not.toHaveBeenCalled();
  });

  it("la query viene passata ripulita dagli spazi ai repository", async () => {
    await searchAll(owner, "  acme  ");
    expect(searchRepo.searchClients).toHaveBeenCalledWith("acme", 5);
  });
});

describe("isolamento per-facet: nessuna fonte può abbattere le altre", () => {
  // L'invariante di resilienza vale per *ogni* fonte, non solo per quelle che
  // capita di rompere in un test: ogni facet ha il suo `.catch(() => [])` e va
  // verificato singolarmente, altrimenti una regressione su un ramo non
  // esercitato (es. `searchLeads` senza catch) passerebbe inosservata.
  const FACETS: { key: keyof SearchResults; fn: typeof searchRepo.searchClients }[] = [
    { key: "clients", fn: searchRepo.searchClients },
    { key: "leads", fn: searchRepo.searchLeads },
    { key: "projects", fn: searchRepo.searchProjects },
    { key: "quotes", fn: searchRepo.searchQuotes },
    { key: "invoices", fn: searchRepo.searchInvoices },
    { key: "communications", fn: searchRepo.searchCommunications },
  ];

  beforeEach(() => {
    // Ogni fonte risponde con un risultato riconoscibile: così un facet vuoto
    // è imputabile solo al suo fallimento, mai al setup.
    for (const { key, fn } of FACETS) {
      vi.mocked(fn).mockResolvedValue([{ id: key, label: key }]);
    }
  });

  for (const broken of FACETS) {
    it(`se ${broken.key} fallisce, gli altri cinque facet rispondono comunque`, async () => {
      vi.mocked(broken.fn).mockRejectedValue(new Error(`${broken.key} down`));
      const res = await searchAll(owner, "acme");
      expect(res[broken.key]).toEqual([]);
      for (const other of FACETS.filter((f) => f.key !== broken.key)) {
        expect(
          res[other.key],
          `${other.key} non deve essere abbattuto da ${broken.key}`,
        ).toEqual([{ id: other.key, label: other.key }]);
      }
    });
  }

  it("tutte e sei le fonti giù: risposta vuota, nessun errore propagato", async () => {
    for (const { fn } of FACETS) {
      vi.mocked(fn).mockRejectedValue(new Error("db down"));
    }
    await expect(searchAll(owner, "acme")).resolves.toEqual({
      clients: [],
      leads: [],
      projects: [],
      quotes: [],
      invoices: [],
      communications: [],
    });
  });
});

describe("clamp del limit e della query — confini", () => {
  // NB: "il confine 50 è ammesso così com'è" (limit=50 → 50) è stato scartato
  // qui: è lo stesso ramo (Math.min(50, n) che non clampa) già coperto da
  // "clampa il limit fuori scala" più sopra (1_000_000 → 50). "decimale"
  // resta invece: è l'unico caso con un input frazionario, l'unico che
  // scoprirebbe una regressione su Math.floor (es. sostituito con Math.round).
  it("limit sotto 1, negativo, decimale e query oltre 200 caratteri", async () => {
    const casi = [
      ["limit sotto 1 → 1", "acme", 0, "acme", 1],
      ["limit negativo → 1", "acme", -10, "acme", 1],
      ["limit decimale → intero inferiore", "acme", 7.9, "acme", 7],
      ["query lunghissima → 200 caratteri", "a".repeat(500), undefined, "a".repeat(200), 5],
    ] as const;
    for (const [caso, query, limit, attesaQuery, attesoLimit] of casi) {
      vi.mocked(searchRepo.searchClients).mockClear();
      await searchAll(owner, query, limit);
      expect(searchRepo.searchClients, caso).toHaveBeenCalledWith(attesaQuery, attesoLimit);
    }
  });
});
