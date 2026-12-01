import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProjectStatus, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError, ValidationError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./project.repository");
vi.mock("@/modules/clients/client.repository");
vi.mock("@/modules/quotes/quote.repository");

import * as projectRepo from "./project.repository";
import * as clientRepo from "@/modules/clients/client.repository";
import * as quoteRepo from "@/modules/quotes/quote.repository";
import {
  archiveProject,
  assertProjectOfClient,
  createProject,
  getProject,
  listProjectOptions,
  listProjects,
  updateProject,
} from "./project.service";
import type { ProjectData } from "./project.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function project(over: Partial<ProjectData> = {}): ProjectData {
  return {
    id: "p1",
    clientId: "c1",
    clientName: "ACME",
    name: "Sito web",
    description: null,
    status: ProjectStatus.draft,
    startDate: null,
    endDate: null,
    estimatedHours: null,
    actualHours: 0,
    billedHours: 0,
    budgetAmount: null,
    currency: "EUR",
    quoteId: null,
    managerId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createProject", () => {
  it("member non può creare", async () => {
    await expect(
      createProject(member, { clientId: "c1", name: "X" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("cliente inesistente → NotFound", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(false);
    await expect(
      createProject(owner, { clientId: "x", name: "Sito" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("owner crea con cliente valido", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(projectRepo.create).mockResolvedValue(project());
    const created = await createProject(owner, { clientId: "c1", name: "Sito web" });
    expect(created.id).toBe("p1");
  });
});

describe("updateProject", () => {
  it("progetto inesistente → NotFound", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(null);
    await expect(
      updateProject(owner, "x", { name: "Y" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("member non può modificare", async () => {
    await expect(
      updateProject(member, "p1", { name: "Y" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(projectRepo.findById).not.toHaveBeenCalled();
  });

  it("senza cambio cliente non ricontrolla l'esistenza del cliente", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    vi.mocked(projectRepo.update).mockResolvedValue(project({ name: "Nuovo" }));
    await updateProject(owner, "p1", { name: "Nuovo" });
    expect(clientRepo.exists).not.toHaveBeenCalled();
  });

  it("stesso clientId del progetto: nessun controllo aggiuntivo", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    vi.mocked(projectRepo.update).mockResolvedValue(project());
    await updateProject(owner, "p1", { clientId: "c1", name: "Nuovo" });
    expect(clientRepo.exists).not.toHaveBeenCalled();
  });

  it("spostando il progetto su un cliente inesistente → NotFound, nessun update", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    vi.mocked(clientRepo.exists).mockResolvedValue(false);
    await expect(
      updateProject(owner, "p1", { clientId: "c2", name: "Nuovo" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(projectRepo.update).not.toHaveBeenCalled();
  });

  it("spostando il progetto su un cliente valido aggiorna, tracciando l'autore", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(projectRepo.update).mockResolvedValue(project({ clientId: "c2" }));
    const updated = await updateProject(owner, "p1", { clientId: "c2", name: "Nuovo" });
    expect(clientRepo.exists).toHaveBeenCalledWith("c2");
    expect(projectRepo.update).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ clientId: "c2" }),
      owner.id,
    );
    expect(updated.clientId).toBe("c2");
  });
});

describe("getProject", () => {
  it("progetto inesistente → NotFound", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(null);
    await expect(getProject(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("member può leggere un progetto (default 'read' sul modulo)", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project());
    await expect(getProject(member, "p1")).resolves.toMatchObject({ id: "p1" });
  });

  it("chi non ha lettura sul modulo è respinto prima della query", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { projects: "none" } };
    await expect(getProject(senzaAccesso, "p1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(projectRepo.findById).not.toHaveBeenCalled();
  });
});

describe("listProjectOptions", () => {
  it("member ottiene le opzioni per le dropdown", async () => {
    vi.mocked(projectRepo.listOptions).mockResolvedValue([
      { id: "p1", name: "Sito web", clientId: "c1" },
    ]);
    await expect(listProjectOptions(member)).resolves.toEqual([
      { id: "p1", name: "Sito web", clientId: "c1" },
    ]);
  });

  it("chi non ha lettura sul modulo non le ottiene", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { projects: "none" } };
    await expect(listProjectOptions(senzaAccesso)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(projectRepo.listOptions).not.toHaveBeenCalled();
  });
});

describe("archiveProject", () => {
  it("member non può archiviare", async () => {
    await expect(archiveProject(member, "p1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(projectRepo.softDelete).not.toHaveBeenCalled();
  });

  it("progetto inesistente → NotFound, nessun soft delete", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(null);
    await expect(archiveProject(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(projectRepo.softDelete).not.toHaveBeenCalled();
  });

  it("owner archivia con soft delete tracciando l'autore", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project());
    vi.mocked(projectRepo.softDelete).mockResolvedValue(
      project({ deletedAt: new Date() }),
    );
    const archived = await archiveProject(owner, "p1");
    expect(projectRepo.softDelete).toHaveBeenCalledWith("p1", owner.id);
    expect(archived.deletedAt).not.toBeNull();
  });
});

describe("listProjects — filtri", () => {
  it("chi non ha lettura è respinto prima della query", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { projects: "none" } };
    await expect(listProjects(senzaAccesso, {})).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(projectRepo.list).not.toHaveBeenCalled();
  });

  it("query assente usa i default di paginazione", async () => {
    vi.mocked(projectRepo.list).mockResolvedValue({
      items: [], total: 0, page: 1, pageSize: 20,
    });
    await listProjects(member, undefined);
    expect(projectRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it("filtri e ordinamento sono inoltrati normalizzati al repository", async () => {
    vi.mocked(projectRepo.list).mockResolvedValue({
      items: [], total: 0, page: 2, pageSize: 50,
    });
    await listProjects(member, {
      status: ProjectStatus.active,
      clientId: "c1",
      search: "sito",
      sort: "name",
      dir: "desc",
      page: "2",
      pageSize: "50",
    });
    expect(projectRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ProjectStatus.active,
        clientId: "c1",
        search: "sito",
        sort: "name",
        dir: "desc",
        page: 2,
        pageSize: 50,
      }),
    );
  });

  it("l'ordinamento per stato è ammesso e arriva al repository", async () => {
    vi.mocked(projectRepo.list).mockResolvedValue({
      items: [], total: 0, page: 1, pageSize: 20,
    });
    await listProjects(member, { sort: "status", dir: "desc" });
    expect(projectRepo.list).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "status", dir: "desc" }),
    );
  });

  it("una colonna di ordinamento non prevista è rifiutata", async () => {
    // `sort` finisce in un orderBy Prisma: la whitelist dello schema è ciò che
    // impedisce di ordinare per colonne arbitrarie passate dalla query string.
    await expect(listProjects(member, { sort: "budgetAmount" })).rejects.toThrow();
    expect(projectRepo.list).not.toHaveBeenCalled();
  });
});

describe("listProjects", () => {
  it("member può leggere", async () => {
    vi.mocked(projectRepo.list).mockResolvedValue({
      items: [project()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    const res = await listProjects(member, {});
    expect(res.total).toBe(1);
  });
});

describe("preventivo di riferimento", () => {
  it("un preventivo di un altro cliente è rifiutato, nessun update", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    vi.mocked(quoteRepo.findById).mockResolvedValue({ id: "q1", clientId: "c2" } as never);
    await expect(updateProject(owner, "p1", { quoteId: "q1" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(projectRepo.update).not.toHaveBeenCalled();
  });

  it("un preventivo inesistente è rifiutato", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project());
    vi.mocked(quoteRepo.findById).mockResolvedValue(null);
    await expect(updateProject(owner, "p1", { quoteId: "q9" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("il valore vuoto toglie il preventivo di riferimento", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ quoteId: "q1" }));
    vi.mocked(projectRepo.update).mockResolvedValue(project());
    await updateProject(owner, "p1", { quoteId: "" });
    expect(vi.mocked(projectRepo.update).mock.calls[0][1]).toMatchObject({ quoteId: null });
    expect(quoteRepo.findById).not.toHaveBeenCalled();
  });

  // Il dialog «Modifica dati» cambia il cliente senza toccare il preventivo:
  // quello del vecchio cliente non è più un riferimento valido.
  it("cambiando cliente, un preventivo di riferimento del vecchio cliente viene tolto", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1", quoteId: "q1" }));
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(quoteRepo.findById).mockResolvedValue({ id: "q1", clientId: "c1" } as never);
    vi.mocked(projectRepo.update).mockResolvedValue(project());
    await updateProject(owner, "p1", { clientId: "c2" });
    expect(vi.mocked(projectRepo.update).mock.calls[0][1]).toMatchObject({
      clientId: "c2",
      quoteId: null,
    });
  });

  it("alla creazione vale lo stesso controllo sul cliente", async () => {
    vi.mocked(clientRepo.exists).mockResolvedValue(true);
    vi.mocked(quoteRepo.findById).mockResolvedValue({ id: "q1", clientId: "c2" } as never);
    await expect(
      createProject(owner, { clientId: "c1", name: "Sito", quoteId: "q1" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

// Usato dai service di preventivi, fatture, spese ed eventi quando un
// documento arriva collegato a un progetto (es. dalle azioni rapide).
describe("assertProjectOfClient", () => {
  it("un progetto di un altro cliente è rifiutato", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    await expect(assertProjectOfClient("p1", "c2")).rejects.toBeInstanceOf(ValidationError);
  });

  it("un progetto inesistente è rifiutato", async () => {
    vi.mocked(projectRepo.findById).mockResolvedValue(null);
    await expect(assertProjectOfClient("p9", "c1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each([
    { caso: "stesso cliente", projectId: "p1", clientId: "c1" },
    { caso: "documento senza cliente", projectId: "p1", clientId: null },
  ])("$caso: passa", async ({ projectId, clientId }) => {
    vi.mocked(projectRepo.findById).mockResolvedValue(project({ clientId: "c1" }));
    await expect(assertProjectOfClient(projectId, clientId)).resolves.toBeUndefined();
  });

  it("senza progetto non legge nulla", async () => {
    await expect(assertProjectOfClient(undefined, "c1")).resolves.toBeUndefined();
    expect(projectRepo.findById).not.toHaveBeenCalled();
  });
});
