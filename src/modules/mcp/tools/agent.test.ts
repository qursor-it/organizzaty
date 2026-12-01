import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { NotFoundError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/comments/comment.service");
vi.mock("@/modules/communications/communication.service");
vi.mock("@/modules/dashboard/dashboard.service");
vi.mock("@/modules/invoices/invoice.service");
vi.mock("@/modules/notes/note.service");
vi.mock("@/modules/note-folders/note-folder.service");
vi.mock("@/modules/projects/project.service");
vi.mock("@/modules/quotes/quote.service");
vi.mock("@/modules/search/search.service");
vi.mock("@/modules/tasks/task.service");
vi.mock("@/modules/audit/audit.service");
vi.mock("@/modules/expenses/expense.service");
vi.mock("@/modules/fixed-costs/fixed-cost.service");
vi.mock("@/modules/payments/payment.service");
vi.mock("@/modules/recurring-incomes/recurring-income.service");
vi.mock("@/modules/email-accounts/email-account.service");
vi.mock("@/modules/users/user.service");

import {
  changeClientStatus,
  getClient,
  listClientOptions,
  updateClient,
  updateContact,
} from "@/modules/clients/client.service";
import {
  changeExpenseStatus,
  updateExpense,
} from "@/modules/expenses/expense.service";
import {
  getCommunication,
  listClientsToRecontact,
  listCommunicationsPage,
} from "@/modules/communications/communication.service";
import { listEmailHistoryPage } from "@/modules/email-accounts/email-account.service";
import { listInvoices } from "@/modules/invoices/invoice.service";
import { listProjectOptions, listProjects, updateProject } from "@/modules/projects/project.service";
import { listQuotes } from "@/modules/quotes/quote.service";
import { createComment } from "@/modules/comments/comment.service";
import { createNote, getNote, listNotes, updateNote } from "@/modules/notes/note.service";
import { listNoteFolders } from "@/modules/note-folders/note-folder.service";
import { searchAll } from "@/modules/search/search.service";
import {
  createTask,
  ensurePersonalWorkspaceId,
  addTimeEntry,
  getTask,
  listSubtasks,
  listTasks,
  listTimeEntries,
  updateTask,
} from "@/modules/tasks/task.service";
import { resolveUserNames } from "@/modules/users/user.service";
import { buildAgentTools, type AgentToolDef } from "./agent.tools";

/**
 * Il registro è TypeScript puro: questi test lo esercitano senza nessun LLM.
 * I service sono mockati — la loro logica (permessi inclusi) ha già i suoi
 * test; qui si verifica l'adattatore: actor passato, proiezioni compatte,
 * errori tradotti in payload didattici.
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

const RICERCA_VUOTA = {
  clients: [],
  leads: [],
  projects: [],
  quotes: [],
  invoices: [],
  communications: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listClientOptions).mockResolvedValue([]);
  vi.mocked(listProjectOptions).mockResolvedValue([]);
  vi.mocked(resolveUserNames).mockResolvedValue(new Map());
  vi.mocked(listTimeEntries).mockResolvedValue([]);
});

describe("buildAgentTools — registro", () => {
  it("a livello read: solo letture, e solo dei moduli che l'utente vede", () => {
    const lettore: AuthUser = member;
    const nomi = buildAgentTools(lettore, { canWrite: false }).map((t) => t.name);
    expect(nomi).toEqual([
      "cerca",
      "quadro_task",
      "lista_task",
      "leggi_task",
      "scheda_cliente",
      "clienti_da_ricontattare",
      "lista_note",
      "lista_cartelle_note",
      "lista_comunicazioni",
      "leggi_comunicazione",
      // Il default member su projects consente la lettura, e su email_accounts
      // è "write" (ogni utente gestisce la propria posta); i moduli economici
      // (manage-only) e l'audit restano fuori dal registro di questo utente.
      "lista_progetti",
      "lista_email",
      // Gruppi per dominio in coda al registro (agent.tools.<gruppo>.ts).
      // Il calendario non ha livello read proprio: le letture richiedono
      // canManageCalendar (calendar: write), che il member di default ha.
      "lista_eventi",
      "leggi_evento",
      // Attività: personali, nessun modulo da cui dipendere.
      "lista_attivita",
      "lista_proposte_call",
      "lista_lead",
      "scheda_lead",
      "lead_da_ricontattare",
      "lista_preventivi",
      "leggi_preventivo",
      // Dei gruppi economici read-only al member di default non arriva nulla
      // (money e forecast sono manage-gated), tranne la SUA finanza personale
      // (personal_finance: write di default); il resto sono letture comuni.
      "finanza_personale",
      "quadro_generale",
      "timeline_cliente",
      "leggi_nota",
      "lista_commenti",
      "lista_utenti",
      "lista_workspace",
      "lista_allegati",
    ]);
    expect(new Set(nomi).size).toBe(nomi.length);
  });

  it("per l'owner il registro è il CRUD completo, senza doppioni", () => {
    const nomi = buildAgentTools(owner, { canWrite: true }).map((t) => t.name);
    expect(nomi).toHaveLength(84);
    expect(new Set(nomi).size).toBe(nomi.length);
  });

  it("senza task e note niente tool di task e note", () => {
    const nomi = buildAgentTools(
      { id: "a9", role: Role.admin, isActive: true, moduleAccess: { tasks: "none", workspaces: "none", notes: "none", note_folders: "none" } },
      { canWrite: true },
    ).map((t) => t.name);
    for (const spento of ["crea_task", "aggiorna_task", "lista_task", "crea_nota", "aggiorna_nota", "leggi_nota", "lista_note", "lista_cartelle_note", "lista_workspace"]) {
      expect(nomi, spento).not.toContain(spento);
    }
    expect(nomi).toContain("aggiungi_commento");
  });

  it("un member che scrive ma senza moduli economici non riceve quei tool", () => {
    const scrittore: AuthUser = member;
    const nomi = buildAgentTools(scrittore, { canWrite: true }).map((t) => t.name);
    expect(nomi).toContain("crea_task");
    expect(nomi).toContain("aggiorna_nota");
    for (const econ of ["lista_incassi", "crea_incasso", "lista_spese", "crea_costo_fisso", "lista_audit"]) {
      expect(nomi, econ).not.toContain(econ);
    }
  });

  it("ogni tool ha una descrizione non banale (è ciò che guida la scelta)", () => {
    for (const t of buildAgentTools(owner, { canWrite: true })) {
      expect(t.description.length, t.name).toBeGreaterThan(60);
    }
  });
});

describe("cerca", () => {
  it("proietta solo i facet non vuoti", async () => {
    vi.mocked(searchAll).mockResolvedValue({
      ...RICERCA_VUOTA,
      clients: [{ id: "c1", label: "ACME Srl", sublabel: "attivo" }],
    });

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "cerca").execute({
      query: "acme",
    })) as Record<string, unknown>;

    expect(out.clienti).toEqual([{ id: "c1", nome: "ACME Srl", dettaglio: "attivo" }]);
    expect(out).not.toHaveProperty("lead");
    expect(out).not.toHaveProperty("fatture");
  });

  it("dice esplicitamente quando non trova nulla", async () => {
    vi.mocked(searchAll).mockResolvedValue(RICERCA_VUOTA);

    const out = await toolByName(buildAgentTools(owner, { canWrite: true }), "cerca").execute({ query: "boh" });

    expect(out).toEqual({ risultati: "nessuno" });
  });

  it("input non valido diventa un errore leggibile, non un crash", async () => {
    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "cerca").execute({
      query: "a",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
  });
});

describe("lista_task", () => {
  const TASK = {
    id: "t1",
    code: "HUB-1",
    title: "Fare una cosa",
    status: "todo",
    priority: "high",
    dueDate: new Date("2026-09-01T10:00:00Z"),
    clientId: "c1",
    projectId: null,
  };

  beforeEach(() => {
    vi.mocked(listTasks).mockResolvedValue({
      items: [TASK] as never,
      total: 42,
      page: 1,
      pageSize: 20,
    });
  });

  it("soloMiei filtra sull'utente corrente", async () => {
    await toolByName(buildAgentTools(owner, { canWrite: true }), "lista_task").execute({ soloMiei: true });

    expect(listTasks).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ assignedToId: "o1" }),
    );
  });

  it("riporta il totale e decora i task coi nomi, non con gli id", async () => {
    vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }]);

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "lista_task").execute({})) as {
      totale: number;
      task: { cliente: string | null; scadenza: string | null }[];
    };

    expect(out.totale).toBe(42);
    expect(out.task[0].cliente).toBe("ACME Srl");
    expect(out.task[0].scadenza).toBe("2026-09-01");
  });

  it("dice a chi è assegnato ogni task, per nome", async () => {
    // Senza, "a chi sono assegnati?" non aveva risposta possibile e l'agente
    // doveva dedurlo dal quadro dei carichi.
    vi.mocked(listTasks).mockResolvedValue({
      items: [{ ...TASK, assignedToId: "u2" }] as never,
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.mocked(resolveUserNames).mockResolvedValue(new Map([["u2", "Marta Bianchi"]]));

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "lista_task").execute({})) as {
      task: { assegnatario: string | null }[];
    };

    expect(out.task[0].assegnatario).toBe("Marta Bianchi");
  });

  it("l'errore tipizzato di un service diventa un payload didattico", async () => {
    vi.mocked(listTasks).mockRejectedValue(new NotFoundError("Task non trovato"));

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "lista_task").execute({})) as {
      errore: string;
    };

    expect(out.errore).toBe("NOT_FOUND: Task non trovato");
  });

  it("un errore imprevisto risale: è un bug, non una risposta", async () => {
    vi.mocked(listTasks).mockRejectedValue(new TypeError("boom"));

    await expect(
      toolByName(buildAgentTools(owner, { canWrite: true }), "lista_task").execute({}),
    ).rejects.toThrow("boom");
  });
});

describe("scheda_cliente", () => {
  beforeEach(() => {
    vi.mocked(getClient).mockResolvedValue({
      id: "c1",
      name: "ACME Srl",
      type: "company",
      status: "active",
      primaryEmail: "info@acme.it",
      phone: null,
      website: null,
      city: "Milano",
      contacts: [
        {
          id: "ct1",
          firstName: "Anna",
          lastName: "Bianchi",
          email: "a@acme.it",
          phone: null,
          role: "CTO",
          isPrimary: true,
        },
      ],
    } as never);
    vi.mocked(listProjects).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    vi.mocked(listTasks).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 50 });
    vi.mocked(listQuotes).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10 });
    vi.mocked(listInvoices).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10 });
    vi.mocked(listCommunicationsPage).mockResolvedValue({ items: [], total: 0 });
  });

  it("per l'owner compone tutti i facet", async () => {
    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "scheda_cliente").execute({
      clientId: "c1",
    })) as Record<string, unknown>;

    expect(out.anagrafica).toMatchObject({ nome: "ACME Srl" });
    expect(out.contatti).toEqual([
      {
        id: "ct1",
        nome: "Anna Bianchi",
        email: "a@acme.it",
        telefono: null,
        ruolo: "CTO",
        principale: true,
      },
    ]);
    expect(listQuotes).toHaveBeenCalled();
    expect(listInvoices).toHaveBeenCalled();
  });

  it("un member senza moduli economici non li vede e i service non vengono chiamati", async () => {
    // Default member: invoices/quotes richiedono livelli che il member non ha
    // (quotes read sì di default — quindi si nega esplicitamente).
    const limitato: AuthUser = {
      ...member,
      moduleAccess: { quotes: "none", invoices: "none" },
    };

    const out = (await toolByName(buildAgentTools(limitato, { canWrite: true }), "scheda_cliente").execute({
      clientId: "c1",
    })) as Record<string, unknown>;

    expect(out.preventivi).toBe("non accessibile");
    expect(out.fatture).toBe("non accessibile");
    expect(listQuotes).not.toHaveBeenCalled();
    expect(listInvoices).not.toHaveBeenCalled();
  });

  it("cliente inesistente: errore didattico, non eccezione", async () => {
    vi.mocked(getClient).mockRejectedValue(new NotFoundError("Cliente non trovato"));

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "scheda_cliente").execute({
      clientId: "sparito",
    })) as { errore: string };

    expect(out.errore).toBe("NOT_FOUND: Cliente non trovato");
  });
});

describe("clienti_da_ricontattare", () => {
  it("passa i filtri al service e formatta le date come giorni", async () => {
    vi.mocked(listClientsToRecontact).mockResolvedValue([
      {
        clientId: "c1",
        clientName: "ACME Srl",
        lastContactAt: new Date("2026-06-15T09:30:00Z"),
        daysSince: 67,
      },
      { clientId: "c2", clientName: "Mai Sentiti Spa", lastContactAt: null, daysSince: null },
    ]);

    const out = (await toolByName(
      buildAgentTools(owner, { canWrite: true }),
      "clienti_da_ricontattare",
    ).execute({ days: 60 })) as { clienti: Record<string, unknown>[] };

    expect(listClientsToRecontact).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ days: 60 }),
    );
    expect(out.clienti[0]).toEqual({
      id: "c1",
      nome: "ACME Srl",
      ultimoContatto: "2026-06-15",
      giorniDiSilenzio: 67,
    });
    expect(out.clienti[1].ultimoContatto).toBeNull();
  });
});

describe("lista_comunicazioni", () => {
  it("riporta il totale vero e le sole righe della pagina", async () => {
    const molte = Array.from({ length: 12 }, (_, i) => ({
      occurredAt: new Date(`2026-08-${String(i + 1).padStart(2, "0")}T10:00:00Z`),
      kind: "email",
      direction: "outbound",
      subject: `Mail ${i}`,
      createdByName: "Anna",
    }));
    vi.mocked(listCommunicationsPage).mockResolvedValue({
      items: molte.slice(0, 5) as never,
      total: 12,
    });

    const out = (await toolByName(
      buildAgentTools(owner, { canWrite: true }),
      "lista_comunicazioni",
    ).execute({ clientId: "c1", limit: 5 })) as {
      totale: number;
      comunicazioni: unknown[];
    };

    expect(listCommunicationsPage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ clientId: "c1", limit: 5 }),
    );
    expect(out.totale).toBe(12);
    expect(out.comunicazioni).toHaveLength(5);
  });
});

describe("leggi_comunicazione", () => {
  it("tronca il corpo lungo invece di riversarlo tutto nel contesto", async () => {
    vi.mocked(getCommunication).mockResolvedValue({
      occurredAt: new Date("2026-08-10T10:00:00Z"),
      kind: "email",
      direction: "inbound",
      subject: "Fiume di parole",
      fromAddress: "cliente@acme.it",
      toAddresses: "noi@qursor.it",
      createdByName: "Anna",
      body: "x".repeat(4500),
    } as never);

    const out = (await toolByName(
      buildAgentTools(owner, { canWrite: true }),
      "leggi_comunicazione",
    ).execute({ id: "k1" })) as { corpo: string; da: string };

    expect(getCommunication).toHaveBeenCalledWith(owner, "k1");
    expect(out.corpo.startsWith("x".repeat(4000))).toBe(true);
    expect(out.corpo).toContain("[troncato]");
    expect(out.da).toBe("cliente@acme.it");
  });
});

describe("lista_email", () => {
  const EMAIL = {
    id: "e1",
    occurredAt: new Date("2026-08-10T10:00:00Z"),
    direction: "inbound",
    subject: "Richiesta",
    fromAddress: "tizio@example.com",
    toAddresses: "noi@qursor.it",
    clientId: null,
    leadId: null,
    clientName: null,
  };

  it("solo_senza_match filtra nel service e riporta il totale vero", async () => {
    vi.mocked(listEmailHistoryPage).mockResolvedValue({
      items: [{ ...EMAIL, id: "orfana" }] as never,
      total: 1,
    });

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "lista_email").execute({
      solo_senza_match: true,
    })) as { totale: number; email: { id: string }[] };

    expect(listEmailHistoryPage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ onlyUnmatched: true }),
    );
    expect(out.totale).toBe(1);
    expect(out.email.map((e) => e.id)).toEqual(["orfana"]);
  });
});

describe("tool di scrittura", () => {
  const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };
  const lettore: AuthUser = member;

  it("compaiono solo col gate di scrittura", () => {
    const nomiAdmin = buildAgentTools(admin, { canWrite: true }).map((t) => t.name);
    const nomiLettore = buildAgentTools(lettore, { canWrite: false }).map((t) => t.name);

    const scritture = [
      "crea_task",
      "aggiorna_task",
      "crea_nota",
      "aggiungi_commento",
    ];
    for (const nome of scritture) {
      expect(nomiAdmin).toContain(nome);
      expect(nomiLettore).not.toContain(nome);
    }
  });

  it("la classe di rischio segue la convenzione dei nomi, senza eccezioni", () => {
    // La classe decide se il tool arriva senza il gate di scrittura MCP: il
    // nome è l'informazione indipendente con cui la si incrocia. L'unica
    // cancellazione rimasta, elimina_preventivo, è `write`.
    for (const t of buildAgentTools(owner, { canWrite: true })) {
      const attesa = /^(crea_|aggiorna_|aggiungi_|converti_|cambia_|genera_|rispondi_|conferma_|annulla_|importa_|compila_|promuovi_|elimina_|registra_)/.test(
        t.name,
      )
        ? "write"
        : "read";
      expect(t.kind, t.name).toBe(attesa);
    }
  });

  it("crea_task passa dall'actor e riporta il codice creato", async () => {
    vi.mocked(createTask).mockResolvedValue({
      id: "t1",
      code: "HUB-42",
      title: "Nuovo task",
      status: "todo",
    } as never);

    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "Nuovo task",
      dueDate: "2026-09-01",
      workspaceId: "w1",
    })) as { creato: { codice: string } };

    expect(createTask).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ title: "Nuovo task", dueDate: "2026-09-01", workspaceId: "w1" }),
    );
    expect(out.creato.codice).toBe("HUB-42");
  });

  it("crea_task riporta il task come è stato salvato, coi nomi al posto degli id", async () => {
    // Priorità, scadenza, assegnatario, cliente e progetto: ciò che l'agente
    // dichiara dopo la scrittura deve venire dal database, non dalla richiesta.
    vi.mocked(createTask).mockResolvedValue({
      id: "t1",
      code: "HUB-44",
      title: "Configurare PayPal",
      status: "todo",
      priority: "high",
      dueDate: new Date("2026-09-25T10:00:00Z"),
      assignedToId: "u3",
      clientId: "c1",
      projectId: "p1",
    } as never);
    vi.mocked(resolveUserNames).mockResolvedValue(new Map([["u3", "Luca Rossi"]]));
    vi.mocked(listClientOptions).mockResolvedValue([{ id: "c1", name: "ACME Srl" }] as never);
    vi.mocked(listProjectOptions).mockResolvedValue([
      { id: "p1", name: "Sito e-commerce ACME" },
    ] as never);

    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "Configurare PayPal",
      assignedToId: "u3",
    })) as { creato: Record<string, unknown> };

    expect(out.creato).toMatchObject({
      codice: "HUB-44",
      stato: "todo",
      priorita: "high",
      scadenza: "2026-09-25",
      assegnatario: "Luca Rossi",
      cliente: "ACME Srl",
      progetto: "Sito e-commerce ACME",
    });
  });

  it("aggiorna_task riporta anche l'assegnatario risultante, per nome", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({
      id: "vero-id",
      code: "HUB-12",
      title: "Foto prodotti",
      status: "todo",
      priority: "low",
      dueDate: null,
      assignedToId: "u2",
      clientId: null,
      projectId: null,
    } as never);
    vi.mocked(resolveUserNames).mockResolvedValue(new Map([["u2", "Marta Bianchi"]]));

    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_task").execute({
      taskId: "HUB-12",
      assignedToId: "u2",
    })) as { aggiornato: Record<string, unknown> };

    expect(out.aggiornato).toMatchObject({ codice: "HUB-12", assegnatario: "Marta Bianchi" });
  });

  it("aggiorna_task risolve il codice HUB-12 all'id vero prima di aggiornare", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({
      id: "vero-id",
      code: "HUB-12",
      title: "T",
      status: "done",
      priority: "medium",
      dueDate: null,
    } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_task").execute({
      taskId: "HUB-12",
      status: "done",
    });

    expect(getTask).toHaveBeenCalledWith(admin, "HUB-12");
    expect(updateTask).toHaveBeenCalledWith(admin, "vero-id", { status: "done" });
  });

  it("aggiorna_task sposta il task su cliente e progetto, e null li scollega", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({
      id: "vero-id",
      code: "HUB-12",
      title: "T",
      status: "todo",
      priority: "medium",
      dueDate: null,
    } as never);
    const aggiorna = toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_task");

    await aggiorna.execute({ taskId: "HUB-12", clientId: "c1", projectId: "p1" });
    expect(updateTask).toHaveBeenLastCalledWith(
      admin,
      "vero-id",
      expect.objectContaining({ clientId: "c1", projectId: "p1" }),
    );

    await aggiorna.execute({ taskId: "HUB-12", projectId: null });
    expect(updateTask).toHaveBeenLastCalledWith(
      admin,
      "vero-id",
      expect.objectContaining({ projectId: null }),
    );
  });

  it("crea_task risolve assignedToId 'me' all'id dell'attore", async () => {
    vi.mocked(createTask).mockResolvedValue({
      id: "t1",
      code: "HUB-43",
      title: "Nuovo task",
      status: "todo",
    } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "Nuovo task",
      assignedToId: "me",
    });

    expect(createTask).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ assignedToId: admin.id }),
    );
  });

  it("aggiorna_task risolve assignedToId 'me' all'id dell'attore", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({
      id: "vero-id",
      code: "HUB-12",
      title: "T",
      status: "done",
      priority: "medium",
      dueDate: null,
    } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_task").execute({
      taskId: "HUB-12",
      assignedToId: "me",
    });

    expect(updateTask).toHaveBeenCalledWith(
      admin,
      "vero-id",
      expect.objectContaining({ assignedToId: admin.id }),
    );
  });

  it("crea_task e aggiorna_task passano il tipo al service", async () => {
    vi.mocked(createTask).mockResolvedValue({ id: "t1", code: "HUB-45", type: "bug" } as never);
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({ id: "vero-id", code: "HUB-12", type: "idea" } as never);
    const tools = buildAgentTools(admin, { canWrite: true });

    const out = (await toolByName(tools, "crea_task").execute({
      title: "Login rotto",
      type: "bug",
    })) as { creato: { tipo: string } };
    await toolByName(tools, "aggiorna_task").execute({ taskId: "HUB-12", type: "idea" });

    expect(createTask).toHaveBeenCalledWith(admin, expect.objectContaining({ type: "bug" }));
    expect(updateTask).toHaveBeenCalledWith(admin, "vero-id", expect.objectContaining({ type: "idea" }));
    expect(out.creato.tipo).toBe("bug");
  });

  it("privato: crea_task lo crea privato sulla board personale, aggiorna_task lo converte", async () => {
    vi.mocked(ensurePersonalWorkspaceId).mockResolvedValue("ws-personale");
    vi.mocked(createTask).mockResolvedValue({ id: "t1", code: "ME-1" } as never);
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({ id: "vero-id", code: "HUB-12" } as never);
    const tools = buildAgentTools(admin, { canWrite: true });

    await toolByName(tools, "crea_task").execute({ title: "Dentista", privato: true });
    await toolByName(tools, "aggiorna_task").execute({ taskId: "HUB-12", privato: false });

    expect(createTask).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ isPrivate: true, workspaceId: "ws-personale" }),
    );
    expect(updateTask).toHaveBeenCalledWith(admin, "vero-id", expect.objectContaining({ isPrivate: false }));
  });

  it("un tipo sconosciuto è un errore didattico, non una chiamata al service", async () => {
    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "X",
      type: "epic",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createTask).not.toHaveBeenCalled();
  });

  it("la descrizione in markdown arriva al service come HTML dell'editor", async () => {
    vi.mocked(createTask).mockResolvedValue({ id: "t1", code: "HUB-46" } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "Checklist rilascio",
      description: "Da fare:\n\n- **build**\n- deploy",
    });

    expect(vi.mocked(createTask).mock.calls[0][1]).toMatchObject({
      description: "<p>Da fare:</p><ul><li><p><strong>build</strong></p></li><li><p>deploy</p></li></ul>",
    });
  });

  it("aggiorna_task senza descrizione non la tocca", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id" } as never);
    vi.mocked(updateTask).mockResolvedValue({ id: "vero-id", code: "HUB-12" } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_task").execute({
      taskId: "HUB-12",
      status: "review",
    });

    expect((vi.mocked(updateTask).mock.calls[0][2] as { description?: string }).description).toBeUndefined();
  });

  it("una descrizione che formattata supera il limite è un errore didattico", async () => {
    // 1200 voci di elenco: sotto i 5000 caratteri di markdown, ben oltre in HTML.
    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "X",
      description: "- a\n".repeat(1200),
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createTask).not.toHaveBeenCalled();
  });

  it("una scadenza malformata è un errore didattico, non una chiamata al service", async () => {
    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "crea_task").execute({
      title: "X",
      dueDate: "domani",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(createTask).not.toHaveBeenCalled();
  });

  it("crea_nota e aggiungi_commento passano dall'actor", async () => {
    vi.mocked(createNote).mockResolvedValue({ id: "n1", title: "Nota" } as never);
    vi.mocked(createComment).mockResolvedValue({ id: "k1" } as never);
    // Il codice/Id del task viene risolto PRIMA del service (getTask accetta
    // anche HUB-xx): qui basta l'id vero.
    vi.mocked(getTask).mockResolvedValue({ id: "t1" } as never);
    const tools = buildAgentTools(admin, { canWrite: true });

    await toolByName(tools, "crea_nota").execute({ content: "testo" });
    await toolByName(tools, "aggiungi_commento").execute({
      entityType: "task",
      entityId: "t1",
      body: "ok",
    });

    expect(createNote).toHaveBeenCalledWith(admin, expect.objectContaining({ content: "<p>testo</p>" }));
    expect(createComment).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({ entityType: "task", entityId: "t1" }),
    );
  });



});

describe("tool CRUD sulle entità estese", () => {
  const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };

  it("aggiorna_nota passa dall'actor e conserva l'identità della nota", async () => {
    vi.mocked(updateNote).mockResolvedValue({ id: "n1", title: "Nuovo titolo" } as never);

    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_nota").execute({
      noteId: "n1",
      title: "Nuovo titolo",
    })) as { aggiornata: { id: string } };

    expect(updateNote).toHaveBeenCalledWith(admin, "n1", { title: "Nuovo titolo" });
    expect(out.aggiornata.id).toBe("n1");
  });

  it("aggiorna_nota non riscrive il contenuto di una nota non di testo (foglio, canvas)", async () => {
    vi.mocked(getNote).mockResolvedValue({ id: "n1", type: "SHEET" } as never);
    vi.mocked(updateNote).mockClear();

    const out = (await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_nota").execute({
      noteId: "n1",
      content: "testo libero",
    })) as { errore: string };

    expect(out.errore).toContain("VALIDATION_ERROR");
    expect(updateNote).not.toHaveBeenCalled();
  });

  it("aggiorna_spesa smista: campi → updateExpense, stato → changeExpenseStatus", async () => {
    vi.mocked(updateExpense).mockResolvedValue({} as never);
    vi.mocked(changeExpenseStatus).mockResolvedValue({ id: "s1", status: "paid" } as never);
    const tool = toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_spesa");

    // Solo campi: il flusso di stato (che muove denaro) NON viene toccato.
    await tool.execute({ expenseId: "s1", amount: 120 });
    expect(updateExpense).toHaveBeenCalledWith(admin, "s1", expect.objectContaining({ amount: 120 }));
    expect(changeExpenseStatus).not.toHaveBeenCalled();

    // Solo stato: passa dal flusso dedicato, niente update generico in più.
    vi.mocked(updateExpense).mockClear();
    await tool.execute({ expenseId: "s1", status: "paid" });
    expect(changeExpenseStatus).toHaveBeenCalledWith(admin, "s1", { status: "paid" });
    expect(updateExpense).not.toHaveBeenCalled();
  });

  it("aggiorna_cliente smista il cambio di stato su changeClientStatus", async () => {
    vi.mocked(updateClient).mockResolvedValue({} as never);
    vi.mocked(changeClientStatus).mockResolvedValue({} as never);
    vi.mocked(getClient).mockResolvedValue({ id: "c1", name: "ACME", status: "archived" } as never);

    await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_cliente").execute({
      clientId: "c1",
      status: "archived",
    });

    expect(changeClientStatus).toHaveBeenCalledWith(admin, "c1", { status: "archived" });
    expect(updateClient).not.toHaveBeenCalled();
  });

  it("aggiorna_contatto passa contatto e cliente al service, solo coi campi da cambiare", async () => {
    vi.mocked(updateContact).mockResolvedValue({ id: "ct1", firstName: "Anna", lastName: null } as never);

    const out = await toolByName(buildAgentTools(admin, { canWrite: true }), "aggiorna_contatto").execute({
      clientId: "c1",
      contactId: "ct1",
      email: "anna@acme.it",
    });

    expect(updateContact).toHaveBeenCalledWith(admin, "ct1", "c1", { email: "anna@acme.it" });
    expect(out).toEqual({ aggiornato: { id: "ct1", nome: "Anna" } });
  });

});

describe("leggi_task", () => {
  it("risolve il codice e restituisce descrizione in testo semplice e subtask", async () => {
    vi.mocked(getTask).mockResolvedValue({
      id: "vero-id",
      code: "TASK-96",
      title: "Textarea che si espande",
      status: "todo",
      priority: "medium",
      type: "feature",
      dueDate: null,
      startDate: null,
      estimatedHours: null,
      assignedToId: null,
      clientId: null,
      projectId: null,
      ownerId: null,
      description: "<p>Riga uno</p><ul><li><p>voce</p></li></ul>",
      updatedAt: new Date("2026-10-01T08:00:00Z"),
    } as never);
    vi.mocked(listSubtasks).mockResolvedValue([
      { id: "s1", title: "Test", done: true },
    ] as never);

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "leggi_task").execute({
      taskId: "TASK-96",
    })) as Record<string, unknown>;

    expect(getTask).toHaveBeenCalledWith(owner, "TASK-96");
    expect(listSubtasks).toHaveBeenCalledWith(owner, "vero-id");
    expect(out).toMatchObject({
      codice: "TASK-96",
      tipo: "feature",
      privato: false,
      descrizione: "Riga uno\nvoce",
      subtask: [{ titolo: "Test", fatto: true }],
    });
  });

  it("un codice inesistente è un errore didattico", async () => {
    vi.mocked(getTask).mockRejectedValue(new NotFoundError("Task non trovato"));

    const out = (await toolByName(buildAgentTools(owner, { canWrite: true }), "leggi_task").execute({
      taskId: "TASK-999",
    })) as { errore: string };

    expect(out.errore).toContain("NOT_FOUND");
  });
});

describe("ore", () => {
  const tools = () => buildAgentTools(owner, { canWrite: true });

  it("registra_ore risolve il codice e registra la voce sull'id vero", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "vero-id", code: "TASK-96" } as never);

    const out = await toolByName(tools(), "registra_ore").execute({
      taskId: "TASK-96",
      minutes: 90,
      note: "fix",
      workedAt: "2026-11-16",
    });

    expect(addTimeEntry).toHaveBeenCalledWith(owner, {
      taskId: "vero-id",
      minutes: 90,
      note: "fix",
      workedAt: "2026-11-16",
    });
    expect(out).toEqual({ registrato: { codice: "TASK-96", minuti: 90 } });
  });

  it("registra_ore su un task inesistente non registra nulla", async () => {
    vi.mocked(getTask).mockRejectedValue(new NotFoundError("Task non trovato"));

    const out = (await toolByName(tools(), "registra_ore").execute({
      taskId: "TASK-999",
      minutes: 30,
    })) as { errore: string };

    expect(out.errore).toContain("NOT_FOUND");
    expect(addTimeEntry).not.toHaveBeenCalled();
  });

  it("leggi_task riporta le ore spese e le voci", async () => {
    vi.mocked(getTask).mockResolvedValue({
      id: "vero-id",
      code: "TASK-96",
      actualHours: 2.5,
      estimatedHours: 4,
      description: null,
      updatedAt: new Date("2026-11-16T09:00:00Z"),
    } as never);
    vi.mocked(listSubtasks).mockResolvedValue([]);
    vi.mocked(listTimeEntries).mockResolvedValue([
      {
        id: "e1",
        taskId: "vero-id",
        userId: "u1",
        userName: "Anna",
        minutes: 150,
        note: null,
        workedAt: new Date("2026-11-16T09:00:00Z"),
      },
    ]);

    const out = await toolByName(tools(), "leggi_task").execute({ taskId: "TASK-96" });

    expect(listTimeEntries).toHaveBeenCalledWith(owner, "vero-id");
    expect(out).toMatchObject({
      stimaOre: 4,
      oreSpese: 2.5,
      voci: [{ data: "2026-11-16", minuti: 150, nota: null, utente: "Anna" }],
    });
  });

  it("lista_progetti riporta stima, spese, fatturate e da fatturare", async () => {
    vi.mocked(listProjects).mockResolvedValue({
      items: [
        {
          id: "p1",
          name: "Sito",
          clientId: "c1",
          status: "active",
          budgetAmount: null,
          estimatedHours: 20,
          actualHours: 12,
          billedHours: 5,
          startDate: null,
          endDate: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    } as never);

    const out = (await toolByName(tools(), "lista_progetti").execute({})) as {
      progetti: unknown[];
    };

    expect(out.progetti[0]).toMatchObject({
      stimaOre: 20,
      oreSpese: 12,
      oreFatturate: 5,
      oreDaFatturare: 7,
    });
  });

  it("aggiorna_progetto imposta le ore fatturate", async () => {
    vi.mocked(updateProject).mockResolvedValue({ id: "p1", name: "Sito", status: "active" } as never);

    await toolByName(tools(), "aggiorna_progetto").execute({ projectId: "p1", billedHours: 8 });

    expect(updateProject).toHaveBeenCalledWith(owner, "p1", { billedHours: 8 });
  });

  it("aggiorna_progetto non azzera le ore fatturate con un null", async () => {
    vi.mocked(updateProject).mockResolvedValue({ id: "p1", name: "Sito", status: "active" } as never);

    await toolByName(tools(), "aggiorna_progetto").execute({ projectId: "p1", billedHours: null });

    expect(updateProject).not.toHaveBeenCalledWith(owner, "p1", { billedHours: 0 });
  });
});

describe("Knowledge Base dai tool delle note", () => {
  const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };

  it("lista_note e lista_cartelle_note passano la sezione, default NOTE", async () => {
    vi.mocked(listNotes).mockResolvedValue({ items: [], total: 0 } as never);
    vi.mocked(listNoteFolders).mockResolvedValue([
      { id: "f1", name: "Dintorni", parentId: null } as never,
    ]);
    const tools = buildAgentTools(admin, { canWrite: false });

    await toolByName(tools, "lista_note").execute({});
    await toolByName(tools, "lista_note").execute({ kind: "KNOWLEDGE" });
    const out = (await toolByName(tools, "lista_cartelle_note").execute({ kind: "KNOWLEDGE" })) as {
      cartelle: unknown[];
    };

    expect(vi.mocked(listNotes).mock.calls.map((c) => (c[1] as { kind: string }).kind)).toEqual([
      "NOTE",
      "KNOWLEDGE",
    ]);
    expect(listNoteFolders).toHaveBeenCalledWith(admin, "KNOWLEDGE");
    expect(out.cartelle).toEqual([{ id: "f1", nome: "Dintorni", madre: null }]);
  });

  it("crea_nota crea la voce KB nella cartella, col markdown convertito per l'editor", async () => {
    vi.mocked(createNote).mockResolvedValue({ id: "n1", title: "Analytics" } as never);
    const tools = buildAgentTools(admin, { canWrite: true });

    await toolByName(tools, "crea_nota").execute({
      kind: "KNOWLEDGE",
      folderId: "f1",
      title: "Analytics",
      content: "## URL\n\n- [Umami](https://analytics.example.com)",
    });

    const arg = vi.mocked(createNote).mock.calls[0][1] as { kind: string; folderId: string; content: string };
    expect(arg).toMatchObject({ kind: "KNOWLEDGE", folderId: "f1" });
    expect(arg.content).toContain("<h2>URL</h2>");
    expect(arg.content).toContain('href="https://analytics.example.com"');
  });

  it("aggiorna_nota converte il nuovo contenuto e lascia stare il solo titolo", async () => {
    vi.mocked(getNote).mockResolvedValue({ id: "n1", type: "TEXT" } as never);
    vi.mocked(updateNote).mockResolvedValue({ id: "n1", title: "T" } as never);
    const tools = buildAgentTools(admin, { canWrite: true });

    await toolByName(tools, "aggiorna_nota").execute({ noteId: "n1", content: "**ok**" });
    await toolByName(tools, "aggiorna_nota").execute({ noteId: "n1", title: "T" });

    expect(vi.mocked(updateNote).mock.calls[0][2]).toMatchObject({ content: "<p><strong>ok</strong></p>" });
    expect(vi.mocked(updateNote).mock.calls[1][2]).toMatchObject({ content: undefined, title: "T" });
  });
});
