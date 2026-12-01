import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";

vi.mock("@/modules/attachments/attachment.service");
vi.mock("@/modules/comments/comment.service");
vi.mock("@/modules/notes/note.service");
vi.mock("@/modules/users/user.service");
vi.mock("@/modules/clients/client.service");
vi.mock("@/modules/tasks/task.service");
vi.mock("@/modules/workspaces/workspace.service");
vi.mock("@/modules/kanban-columns/kanban-column.service");

import { listAttachmentsPage } from "@/modules/attachments/attachment.service";
import { getClient } from "@/modules/clients/client.service";
import { listComments } from "@/modules/comments/comment.service";
import { getNote } from "@/modules/notes/note.service";
import { getTask } from "@/modules/tasks/task.service";
import { listColumns } from "@/modules/kanban-columns/kanban-column.service";
import { listWorkspaces } from "@/modules/workspaces/workspace.service";
import { listUserOptions, resolveUserNames } from "@/modules/users/user.service";
import { anteprimaNota, buildLettureTools } from "./agent.tools.letture";
import type { AgentToolDef } from "./agent.toolkit";

/**
 * Letture di contesto: i service (mockati) fanno già privacy e permessi.
 * Qui si verifica l'adattatore — offerta dei tool e proiezioni, in
 * particolare il testo delle note (integrale ma ripulito e troncato).
 */

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function toolByName(tools: AgentToolDef[], name: string): AgentToolDef {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool ${name} non trovato`);
  return t;
}

const NOTA = {
  id: "n1",
  type: "TEXT",
  authorId: "o1",
  clientId: "c1",
  leadId: null,
  projectId: null,
  title: "Appunti call",
  content: "<p>Testo</p>",
  isPublic: true,
  updatedAt: new Date("2026-09-01T10:00:00Z"),
};

const ALLEGATO = {
  id: "f1",
  entityType: "client",
  entityId: "c1",
  fileName: "contratto.pdf",
  mimeType: "application/pdf",
  fileSize: 900,
  uploadedById: "u9",
  createdAt: new Date("2026-09-01T10:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listUserOptions).mockResolvedValue([
    { id: "u9", name: "Anna", googleCalendarEmail: null },
  ]);
  vi.mocked(resolveUserNames).mockResolvedValue(new Map([["u9", "Anna"]]));
});

describe("buildLettureTools — offerta", () => {
  it("note, commenti e nomi sono per tutti; gli allegati seguono il modulo attachments", () => {
    // Default member: attachments "read" → vede gli allegati non economici
    // (sui preventivi/fatture il rifiuto arriva dal service, per-chiamata).
    const senzaAllegati: AuthUser = { ...member, moduleAccess: { attachments: "none" } };

    expect(buildLettureTools(member).map((t) => t.name)).toEqual([
      "leggi_nota",
      "lista_commenti",
      "lista_utenti",
      "lista_workspace",
      "lista_allegati",
    ]);
    expect(buildLettureTools(senzaAllegati).map((t) => t.name)).toEqual([
      "leggi_nota",
      "lista_commenti",
      "lista_utenti",
      "lista_workspace",
    ]);
  });
});

describe("leggi_nota", () => {
  it("restituisce il testo intero, senza i tag dell'editor", async () => {
    const lungo = "parola ".repeat(60).trim();
    vi.mocked(getNote).mockResolvedValue({
      ...NOTA,
      content: `<h1>Titolo</h1><p>${lungo}</p>`,
    } as never);
    vi.mocked(getClient).mockResolvedValue({ id: "c1", name: "ACME Srl" } as never);

    const out = (await toolByName(buildLettureTools(owner), "leggi_nota").execute({
      noteId: "n1",
    })) as { contenuto: string; collegamenti: Record<string, unknown> };

    expect(getNote).toHaveBeenCalledWith(owner, "n1");
    expect(out.contenuto).toBe(`Titolo ${lungo}`);
    // Nessuna anteprima: qui il testo serve intero (lista_note taglia a 160).
    expect(out.contenuto.length).toBeGreaterThan(160);
    // Il collegamento porta nome leggibile oltre all'id (regola 4).
    expect(out.collegamenti).toEqual({
      cliente: { id: "c1", nome: "ACME Srl" },
      progetto: null,
      lead: null,
    });
  });

  it("un foglio arriva come tabella con i valori calcolati, non come JSON", async () => {
    vi.mocked(getNote).mockResolvedValue({
      ...NOTA,
      type: "SHEET",
      content: JSON.stringify({
        v: 1,
        rows: ["r1", "r2"],
        cols: ["a", "b"],
        cells: { "r1:a": { input: "Luce" }, "r1:b": { input: "80" }, "r2:b": { input: "={r1!b}*2" } },
        colWidths: {},
      }),
    } as never);

    const out = (await toolByName(buildLettureTools(owner), "leggi_nota").execute({
      noteId: "n1",
    })) as { tipo: string; contenuto: string };

    expect(out.tipo).toBe("foglio");
    expect(out.contenuto).toBe(
      ["|  | A | B |", "| --- | --- | --- |", "| 1 | Luce | 80 |", "| 2 |  | 160 |"].join("\n"),
    );
  });

  it("oltre la soglia tronca e lo dichiara", async () => {
    vi.mocked(getNote).mockResolvedValue({ ...NOTA, content: "x".repeat(9000) } as never);

    const out = (await toolByName(buildLettureTools(owner), "leggi_nota").execute({
      noteId: "n1",
    })) as { contenuto: string };

    expect(out.contenuto.startsWith("x".repeat(8000))).toBe(true);
    expect(out.contenuto).toContain("[troncato]");
  });
});

describe("lista_commenti", () => {
  it("passa entità e id al service (dal più recente) e proietta il testo in chiaro", async () => {
    vi.mocked(getTask).mockResolvedValue({ id: "t1" } as never);
    vi.mocked(listComments).mockResolvedValue([
      {
        id: "k1",
        entityType: "task",
        entityId: "t1",
        authorId: "u9",
        authorName: "Anna",
        body: "<p>Ok, <strong>procedi</strong></p>",
        createdAt: new Date("2026-09-01T10:30:00Z"),
      },
    ]);

    const out = (await toolByName(buildLettureTools(owner), "lista_commenti").execute({
      entityType: "task",
      entityId: "t1",
    })) as { commenti: Record<string, unknown>[] };

    expect(listComments).toHaveBeenCalledWith(owner, {
      entityType: "task",
      entityId: "t1",
      limit: 50,
      order: "desc",
    });
    expect(out.commenti[0]).toEqual({
      autore: "Anna",
      // Ora italiana: 10:30Z a settembre è 12:30 a Roma (CEST).
      quando: "2026-09-01 12:30",
      testo: "Ok, procedi",
    });
  });
});

describe("lista_allegati", () => {
  it("proietta dimensioni leggibili e chi ha caricato, senza contenuto del file", async () => {
    vi.mocked(listAttachmentsPage).mockResolvedValue({
      items: [
        ALLEGATO,
        { ...ALLEGATO, id: "f2", fileSize: 2048 },
        { ...ALLEGATO, id: "f3", fileSize: 3 * 1024 * 1024 },
      ] as never,
      total: 3,
    });

    const out = (await toolByName(buildLettureTools(owner), "lista_allegati").execute({
      entityType: "client",
      entityId: "c1",
    })) as { totale: number; allegati: Record<string, unknown>[] };

    expect(listAttachmentsPage).toHaveBeenCalledWith(owner, "client", "c1", 50);
    expect(out.totale).toBe(3);
    expect(out.allegati.map((a) => a.dimensione)).toEqual(["900 B", "2.0 KB", "3.0 MB"]);
    expect(out.allegati[0]).toEqual({
      nomeFile: "contratto.pdf",
      tipo: "application/pdf",
      dimensione: "900 B",
      caricatoDa: "Anna",
      quando: "2026-09-01",
    });
  });

  it("non chiede i nomi degli utenti se non c'è nessun caricatore da nominare", async () => {
    vi.mocked(listAttachmentsPage).mockResolvedValue({
      items: [{ ...ALLEGATO, uploadedById: null }] as never,
      total: 1,
    });

    const out = (await toolByName(buildLettureTools(owner), "lista_allegati").execute({
      entityType: "client",
      entityId: "c1",
    })) as { allegati: { caricatoDa: string | null }[] };

    expect(listUserOptions).not.toHaveBeenCalled();
    expect(out.allegati[0].caricatoDa).toBeNull();
  });

  it("caricatore che non e' piu' tra i nomi noti: Ex membro", async () => {
    vi.mocked(listAttachmentsPage).mockResolvedValue({
      items: [{ ...ALLEGATO, uploadedById: "uscito" }] as never,
      total: 1,
    });

    const out = (await toolByName(buildLettureTools(owner), "lista_allegati").execute({
      entityType: "client",
      entityId: "c1",
    })) as { allegati: { caricatoDa: string | null }[] };

    expect(out.allegati[0].caricatoDa).toBe("Ex membro");
  });
});

describe("lista_utenti", () => {
  it("proietta solo id e nome, per risolvere i nomi in id", async () => {
    const out = (await toolByName(buildLettureTools(owner), "lista_utenti").execute(
      {},
    )) as { totale: number; utenti: Record<string, unknown>[] };

    expect(out.totale).toBe(1);
    expect(out.utenti[0]).toEqual({ id: "u9", nome: "Anna" });
  });
});

describe("anteprimaNota (lista_note)", () => {
  it.each([
    ["TEXT", "<p>Ciao <b>mondo</b></p>", "Ciao mondo"],
    ["CANVAS", '[{"id":"x","version":1}]', "(disegno canvas: contenuto non testuale)"],
    [
      "SHEET",
      '{"rows":["r1"],"cols":["a","b"],"cells":{"r1:a":{"input":"Voce"},"r1:b":{"input":"=1+1"}}}',
      "Voce 2",
    ],
  ])("%s", (type, content, expected) => {
    expect(anteprimaNota({ type, content })).toBe(expected);
  });
});

describe("lista_workspace", () => {
  it("elenca le board condivise e quelle private dell'utente, segnate", async () => {
    vi.mocked(listWorkspaces).mockImplementation(async (_actor, isPrivate) =>
      (isPrivate
        ? [{ id: "w2", name: "Personale", key: "ME", isPrivate: true }]
        : [{ id: "w1", name: "Hub", key: "HUB", isPrivate: false }]) as never,
    );
    vi.mocked(listColumns).mockResolvedValue([] as never);

    const out = (await toolByName(buildLettureTools(member), "lista_workspace").execute({})) as {
      nome: string;
      privata: boolean;
    }[];

    expect(listWorkspaces).toHaveBeenCalledWith(member, true);
    expect(out.map((w) => [w.nome, w.privata])).toEqual([
      ["Hub", false],
      ["Personale", true],
    ]);
  });

  it("senza note, board e allegati restano commenti e nomi", () => {
    expect(buildLettureTools({ ...member, moduleAccess: { notes: "none", workspaces: "none", attachments: "none" } }).map((t) => t.name)).toEqual([
      "lista_commenti",
      "lista_utenti",
    ]);
  });
});
