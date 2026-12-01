import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import {
  ConflictError,
  NotFoundError,
  PermissionDeniedError,
} from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./tag.repository");

import * as tagRepo from "./tag.repository";
import {
  assignTag,
  createTag,
  deleteTag,
  findOrCreateTag,
  getTagsForEntity,
  listTags,
  unassignTag,
  updateTag,
} from "./tag.service";
import type { TagRecord } from "./tag.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

function tag(over: Partial<TagRecord> = {}): TagRecord {
  return {
    id: "t1",
    organizationId: DEFAULT_ORGANIZATION_ID,
    name: "premium",
    color: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("createTag", () => {
  it("rifiuta duplicato case-insensitive", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(tag());
    await expect(createTag(owner, { name: "PREMIUM" })).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("crea se non esiste", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(null);
    vi.mocked(tagRepo.create).mockResolvedValue(tag({ name: "nuovo" }));
    const created = await createTag(owner, { name: "nuovo" });
    expect(created.name).toBe("nuovo");
  });
});

describe("findOrCreateTag", () => {
  it("ritorna l'esistente senza ricrearlo", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(tag());
    const t = await findOrCreateTag(owner, "Premium");
    expect(t.id).toBe("t1");
    expect(tagRepo.create).not.toHaveBeenCalled();
  });

  it("member non può crearne al volo", async () => {
    await expect(findOrCreateTag(member, "nuovo")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(tagRepo.findByNameInsensitive).not.toHaveBeenCalled();
  });

  it("crea quando non esiste, con il nome ripulito dagli spazi", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(null);
    vi.mocked(tagRepo.create).mockResolvedValue(tag({ name: "nuovo" }));
    await findOrCreateTag(owner, "  nuovo  ");
    expect(tagRepo.findByNameInsensitive).toHaveBeenCalledWith("nuovo");
    expect(tagRepo.create).toHaveBeenCalledWith({ name: "nuovo" });
  });
});

describe("listTags / getTagsForEntity", () => {
  it("member legge i tag (default 'read' sul modulo)", async () => {
    vi.mocked(tagRepo.list).mockResolvedValue([tag()]);
    await expect(listTags(member)).resolves.toHaveLength(1);
  });

  it("chi ha 'none' sul modulo non li legge", async () => {
    const senzaAccesso: AuthUser = { ...member, moduleAccess: { tags: "none" } };
    await expect(listTags(senzaAccesso)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(tagRepo.list).not.toHaveBeenCalled();
  });

  it("i tag di un'entità sono chiesti al repository per tipo e id", async () => {
    vi.mocked(tagRepo.listForEntity).mockResolvedValue([tag()]);
    await getTagsForEntity(member, "client", "c1");
    expect(tagRepo.listForEntity).toHaveBeenCalledWith("client", "c1");
  });
});

describe("updateTag", () => {
  it("rinominare su un nome già usato da un ALTRO tag → Conflict", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(tag({ id: "t2" }));
    await expect(updateTag(owner, "t1", { name: "premium" })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(tagRepo.update).not.toHaveBeenCalled();
  });

  it("ri-salvare lo stesso tag con il proprio nome è consentito", async () => {
    vi.mocked(tagRepo.findByNameInsensitive).mockResolvedValue(tag({ id: "t1" }));
    vi.mocked(tagRepo.update).mockResolvedValue(tag());
    await expect(updateTag(owner, "t1", { name: "premium" })).resolves.toBeTruthy();
    expect(tagRepo.update).toHaveBeenCalled();
  });

  it("aggiornare solo il colore non innesca il controllo sui duplicati", async () => {
    vi.mocked(tagRepo.update).mockResolvedValue(tag({ color: "#fff" }));
    await updateTag(owner, "t1", { color: "#fff" });
    expect(tagRepo.findByNameInsensitive).not.toHaveBeenCalled();
  });
});

describe("unassignTag", () => {
  it("member non può dissociare", async () => {
    await expect(
      unassignTag(member, "t1", { entityType: "client", entityId: "c1" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("dissocia il tag dall'entità", async () => {
    await unassignTag(owner, "t1", { entityType: "lead", entityId: "l1" });
    expect(tagRepo.unassign).toHaveBeenCalledWith("t1", "lead", "l1");
  });
  // La validazione di entityType (assignTagSchema, condiviso con assignTag)
  // è già coperta da "rifiuta entityType non valido" in describe("assignTag").
});

describe("assignTag", () => {
  it("associa in modo idempotente (delegato all'upsert del repo)", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(tag());
    await assignTag(owner, "t1", { entityType: "client", entityId: "c1" });
    expect(tagRepo.assign).toHaveBeenCalledWith("t1", "client", "c1");
  });

  it("rifiuta entityType non valido", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(tag());
    await expect(
      assignTag(owner, "t1", { entityType: "invoice", entityId: "i1" }),
    ).rejects.toThrow();
  });
});

describe("deleteTag", () => {
  it("elimina il tag (cascade sulle associazioni)", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(tag());
    await deleteTag(owner, "t1");
    expect(tagRepo.remove).toHaveBeenCalledWith("t1");
  });

  it("tag inesistente → NotFound, nessuna cancellazione", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(null);
    await expect(deleteTag(owner, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect(tagRepo.remove).not.toHaveBeenCalled();
  });
});

describe("permessi member: creare/modificare/eliminare tag", () => {
  it("member non può creare, modificare o eliminare un tag", async () => {
    await expect(createTag(member, { name: "x" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(updateTag(member, "t1", { name: "x" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(deleteTag(member, "t1")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect(tagRepo.remove).not.toHaveBeenCalled();
  });
});

describe("assignTag — casi limite", () => {
  it("member non può associare", async () => {
    await expect(
      assignTag(member, "t1", { entityType: "client", entityId: "c1" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("tag inesistente → NotFound, nessuna associazione", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(null);
    await expect(
      assignTag(owner, "x", { entityType: "client", entityId: "c1" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(tagRepo.assign).not.toHaveBeenCalled();
  });

  it("entityId mancante rifiutato", async () => {
    vi.mocked(tagRepo.findById).mockResolvedValue(tag());
    await expect(
      assignTag(owner, "t1", { entityType: "client", entityId: "" }),
    ).rejects.toThrow();
    expect(tagRepo.assign).not.toHaveBeenCalled();
  });
});
